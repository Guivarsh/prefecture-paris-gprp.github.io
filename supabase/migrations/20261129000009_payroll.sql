-- =============================================================================
-- 0009 — Heures, rémunérations et bulletins de paie des agents (§10).
--
-- Formule reconstituée et vérifiée sur la sauvegarde (55/56 lignes exactes) :
--   heures payées = min(heures, plafond d'heures)
--   salaire       = arrondi(heures payées × taux)
--   prime         = palier de présence le plus élevé atteint (heures réelles)
--   brut          = min(salaire + prime + bonus − retenues, plafond de paie)
-- Taux : celui du contrat signé en vigueur s'il en fixe un, sinon le taux du
-- grade dans les règles de paie.
-- Les bulletins sont des INSTANTANÉS : modifier un taux ne recalcule jamais
-- un bulletin validé ; une correction crée une nouvelle version.
-- =============================================================================

create table public.pay_rule_versions (
  id uuid primary key default gen_random_uuid(),
  version int not null unique,
  params jsonb not null,
  reason text not null,
  source text not null default 'admin' check (source in ('admin', 'import')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);

-- Version 1 : config.payes de la sauvegarde (taux rattachés aux grades par leur nom).
insert into public.pay_rule_versions(version, params, reason, source)
select 1, jsonb_build_object(
  'plafondHeures', 20, 'payeMax', 100000,
  'primes', '[{"nom":"Présence haute","heures":15,"montant":5000},{"nom":"Présence moyenne","heures":10,"montant":3750},{"nom":"Présence faible","heures":5,"montant":1000}]'::jsonb,
  'retenues', '[]'::jsonb,
  'grades', coalesce((select jsonb_agg(jsonb_build_object('grade_id', g.id, 'grade', g.name, 'taux', t.taux) order by t.taux desc)
    from (values ('Agent service de la protection', 3300), ('Responsable adjoint service de la protection', 3600),
      ('Responsable service de la protection', 3750), ('Agent administratif', 3300), ('Délégué territorial', 3650),
      ('Inspecteur des finances publiques', 3800), ('Directeur des finances publiques', 4200),
      ('Secrétaire général de la zone de défense et de sécurité de Paris', 4000), ('Chef de cabinet', 4000),
      ('Directeur de cabinet', 4500), ('Sous-préfet', 4700), ('Préfet délégué', 4850), ('Préfet', 4950), ('Chargé de mission', 3700),
      ('Préfet de région', 5000), ('Directeur adjoint des finances publiques', 4000)) t(name, taux)
    join public.grades g on g.name = t.name), '[]'::jsonb)),
  'Valeurs de la sauvegarde du 25/11/2026 (config.payes)', 'import';

create or replace function private.current_pay_rules()
returns public.pay_rule_versions language sql stable security definer set search_path = '' as $$
  select * from public.pay_rule_versions order by version desc limit 1
$$;

create or replace function private.validate_pay_params(p jsonb)
returns void language plpgsql immutable as $$
declare x jsonb;
begin
  if (p ->> 'plafondHeures') is not null and ((p ->> 'plafondHeures')::numeric <= 0 or (p ->> 'plafondHeures')::numeric > 168) then
    raise exception 'Plafond d''heures invalide (1 à 168)' using errcode = '22023';
  end if;
  if (p ->> 'payeMax') is not null and (p ->> 'payeMax')::numeric <= 0 then raise exception 'Plafond de paie invalide' using errcode = '22023'; end if;
  for x in select * from jsonb_array_elements(coalesce(p -> 'grades', '[]')) loop
    if (x ->> 'taux') is null or (x ->> 'taux')::numeric < 0 then raise exception 'Taux de grade invalide : %', x ->> 'grade' using errcode = '22023'; end if;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p -> 'primes', '[]')) loop
    if coalesce(trim(x ->> 'nom'), '') = '' or (x ->> 'heures')::numeric < 0 or (x ->> 'montant')::numeric < 0 then
      raise exception 'Prime invalide : nom, seuil d''heures et montant positifs requis' using errcode = '22023';
    end if;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p -> 'retenues', '[]')) loop
    if coalesce(trim(x ->> 'nom'), '') = '' or (x ->> 'type') not in ('fixe', 'pourcentage') or (x ->> 'valeur')::numeric < 0
       or ((x ->> 'type') = 'pourcentage' and (x ->> 'valeur')::numeric > 100) then
      raise exception 'Retenue invalide : nom, type (fixe/pourcentage) et valeur requis' using errcode = '22023';
    end if;
  end loop;
end $$;

-- Calcul centralisé (aperçu, validation et correction utilisent cette fonction).
create or replace function private.compute_pay(p jsonb, p_hours numeric, p_taux numeric, p_bonus bigint, p_retenue bigint)
returns jsonb language plpgsql immutable as $$
declare
  v_cap numeric := nullif(p ->> 'plafondHeures', '')::numeric; v_max bigint := nullif(p ->> 'payeMax', '')::bigint;
  v_paid numeric; v_sal bigint; v_prime jsonb; v_prime_amount bigint := 0; v_base bigint; v_ret jsonb := '[]'::jsonb;
  v_ret_total bigint := coalesce(p_retenue, 0); r jsonb; m bigint; v_brut bigint; v_capped boolean := false;
begin
  if p_hours < 0 or p_hours > 168 then raise exception 'Nombre d''heures invalide' using errcode = '22023'; end if;
  v_paid := case when v_cap is not null then least(p_hours, v_cap) else p_hours end;
  v_sal := round(v_paid * coalesce(p_taux, 0));
  select x into v_prime from jsonb_array_elements(coalesce(p -> 'primes', '[]')) x
    where p_hours >= (x ->> 'heures')::numeric order by (x ->> 'heures')::numeric desc limit 1;
  if v_prime is not null then v_prime_amount := (v_prime ->> 'montant')::bigint; end if;
  v_base := v_sal + v_prime_amount + coalesce(p_bonus, 0);
  if coalesce(p_retenue, 0) > 0 then v_ret := v_ret || jsonb_build_object('nom', 'Retenue individuelle', 'montant', p_retenue); end if;
  for r in select * from jsonb_array_elements(coalesce(p -> 'retenues', '[]')) loop
    m := case when r ->> 'type' = 'pourcentage' then round(v_base * (r ->> 'valeur')::numeric / 100) else (r ->> 'valeur')::bigint end;
    v_ret := v_ret || jsonb_build_object('nom', r ->> 'nom', 'montant', m);
    v_ret_total := v_ret_total + m;
  end loop;
  v_brut := greatest(v_base - v_ret_total, 0);
  if v_max is not null and v_brut > v_max then v_brut := v_max; v_capped := true; end if;
  return jsonb_build_object('heures', p_hours, 'heuresPayees', v_paid, 'plafondHeures', v_cap, 'taux', p_taux, 'salaire', v_sal,
    'prime', v_prime_amount, 'primeNom', coalesce(v_prime ->> 'nom', ''), 'bonus', coalesce(p_bonus, 0), 'retenues', v_ret,
    'totalRetenues', v_ret_total, 'brut', v_brut, 'plafonne', v_capped, 'payeMax', v_max);
end $$;

-- Saisie des heures : une ligne par agent et par semaine, historisée.
create table public.pay_hours (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  period text not null check (period ~ '^[0-9]{4}-S[0-9]{2}$'),
  hours numeric(6,2) not null check (hours between 0 and 168),
  bonus bigint not null default 0 check (bonus >= 0),
  bonus_reason text,
  deduction bigint not null default 0 check (deduction >= 0),
  deduction_reason text,
  note text,
  entered_by uuid references public.profiles(id),
  entered_by_name text,
  updated_at timestamptz not null default now(),
  unique (agent_id, period),
  check (bonus = 0 or coalesce(trim(bonus_reason), '') <> ''),
  check (deduction = 0 or coalesce(trim(deduction_reason), '') <> '')
);
create trigger pay_hours_nodelete before delete on public.pay_hours for each row execute function private.forbid_delete();
create table public.pay_hours_history (
  id bigint generated always as identity primary key,
  hours_id uuid not null references public.pay_hours(id),
  before jsonb, after jsonb not null, reason text, actor_id uuid references public.profiles(id), actor_name text,
  at timestamptz not null default now()
);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  agent_id uuid not null references public.agents(id),
  period text not null check (period ~ '^[0-9]{4}-S[0-9]{2}$'),
  version int not null default 1,
  supersedes_id uuid references public.payslips(id),
  status text not null default 'valide' check (status in ('valide', 'paye', 'remplace')),
  amount bigint not null check (amount >= 0),
  snapshot jsonb not null,
  rule_version int,
  correction_reason text,
  validated_by uuid references public.profiles(id), validated_by_name text, validated_at timestamptz not null default now(),
  paid_by uuid references public.profiles(id), paid_by_name text, paid_at timestamptz,
  pdf_path text, pdf_status text not null default 'pending' check (pdf_status in ('pending', 'generated', 'failed')),
  created_at timestamptz not null default now()
);
create unique index payslips_active_uq on public.payslips(agent_id, period) where status in ('valide', 'paye');
create trigger payslips_nodelete before delete on public.payslips for each row execute function private.forbid_delete();
create or replace function private.protect_payslip()
returns trigger language plpgsql as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if (to_jsonb(new) - array['status', 'paid_by', 'paid_by_name', 'paid_at', 'pdf_path', 'pdf_status'])
     is distinct from (to_jsonb(old) - array['status', 'paid_by', 'paid_by_name', 'paid_at', 'pdf_path', 'pdf_status']) then
    raise exception 'Un bulletin de paie est un instantané immuable : utiliser une correction' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger payslips_protect before update on public.payslips for each row execute function private.protect_payslip();

-- Taux applicable : contrat signé en vigueur, sinon grade.
create or replace function private.agent_rate(p_agent uuid, p_rules jsonb)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select jsonb_build_object('taux', (v.data ->> 'taux')::numeric, 'source', 'contrat ' || c.ref)
     from public.contracts c join public.contract_versions v on v.contract_id = c.id and v.version = c.current_version
     where c.agent_id = p_agent and c.status = 'signe' and (v.data ->> 'taux') is not null
     order by c.created_at desc limit 1),
    (select jsonb_build_object('taux', (g ->> 'taux')::numeric, 'source', 'grade ' || (g ->> 'grade'))
     from public.agents a, jsonb_array_elements(p_rules -> 'grades') g
     where a.id = p_agent and (g ->> 'grade_id')::uuid = a.grade_id),
    jsonb_build_object('taux', null, 'source', 'aucun taux (grade sans taux et pas de contrat signé)'))
$$;

create or replace function private.actor_name()
returns text language sql stable security definer set search_path = '' as $$
  select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid()
$$;

-- -----------------------------------------------------------------------------
-- RPC
-- -----------------------------------------------------------------------------
create or replace function public.pay_set_hours(p_agent uuid, p_period text, p_hours numeric, p_note text default null,
  p_bonus bigint default 0, p_bonus_reason text default null, p_deduction bigint default 0, p_deduction_reason text default null,
  p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare h public.pay_hours; v_id uuid; v_after jsonb;
begin
  perform private.require_perm('paie.hours');
  perform private.period_monday(p_period);
  if not exists (select 1 from public.agents where id = p_agent) then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  if exists (select 1 from public.payslips where agent_id = p_agent and period = p_period and status in ('valide', 'paye')) then
    raise exception 'Un bulletin est déjà validé pour cette semaine : passer par une correction de bulletin' using errcode = '22023';
  end if;
  select * into h from public.pay_hours where agent_id = p_agent and period = p_period for update;
  if h.id is not null and coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire pour modifier une saisie' using errcode = '22023'; end if;
  insert into public.pay_hours(agent_id, period, hours, bonus, bonus_reason, deduction, deduction_reason, note, entered_by, entered_by_name)
  values (p_agent, p_period, p_hours, coalesce(p_bonus, 0), nullif(trim(p_bonus_reason), ''), coalesce(p_deduction, 0),
          nullif(trim(p_deduction_reason), ''), nullif(trim(p_note), ''), auth.uid(), private.actor_name())
  on conflict (agent_id, period) do update set hours = excluded.hours, bonus = excluded.bonus, bonus_reason = excluded.bonus_reason,
    deduction = excluded.deduction, deduction_reason = excluded.deduction_reason, note = excluded.note,
    entered_by = excluded.entered_by, entered_by_name = excluded.entered_by_name, updated_at = now()
  returning id into v_id;
  select to_jsonb(x) - array['id', 'agent_id', 'period'] into v_after from public.pay_hours x where id = v_id;
  insert into public.pay_hours_history(hours_id, before, after, reason, actor_id, actor_name)
  values (v_id, case when h.id is not null then to_jsonb(h) - array['id', 'agent_id', 'period'] end, v_after, p_reason, auth.uid(), private.actor_name());
  perform private.audit(case when h.id is null then 'pay_hours_set' else 'pay_hours_update' end, 'pay_hours', v_id::text,
    to_jsonb(h), v_after, 'paie', p_reason);
  return v_id;
end $$;

-- Aperçu détaillé (aucune écriture) pour une semaine.
create or replace function public.pay_preview(p_period text)
returns table (agent_id uuid, agent_name text, hours_id uuid, rate_source text, calc jsonb, existing_payslip uuid, existing_status text)
language plpgsql stable security definer set search_path = '' as $$
declare r public.pay_rule_versions := private.current_pay_rules();
begin
  if not private.has_any_perm(array['paie.validate', 'paie.read']) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return query
  select a.id, a.first_name || ' ' || upper(a.last_name), h.id, rate ->> 'source',
    private.compute_pay(r.params, h.hours, (rate ->> 'taux')::numeric, h.bonus, h.deduction)
      || jsonb_build_object('bonusMotif', h.bonus_reason, 'retenueMotif', h.deduction_reason, 'tauxSource', rate ->> 'source', 'regles', r.version),
    ps.id, ps.status
  from public.pay_hours h join public.agents a on a.id = h.agent_id
  cross join lateral (select private.agent_rate(a.id, r.params) as rate) x
  left join public.payslips ps on ps.agent_id = a.id and ps.period = p_period and ps.status in ('valide', 'paye')
  where h.period = p_period order by a.last_name, a.first_name;
end $$;

create or replace function public.pay_validate(p_period text, p_agents uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare r public.pay_rule_versions := private.current_pay_rules(); x record; n int := 0; v_id uuid; v_ref text;
begin
  perform private.require_perm('paie.validate');
  for x in select * from public.pay_preview(p_period) p where p.agent_id = any(p_agents) loop
    if x.existing_payslip is not null then continue; end if;
    if (x.calc ->> 'taux') is null then raise exception 'Aucun taux applicable pour % (%).', x.agent_name, x.rate_source using errcode = '22023'; end if;
    v_ref := private.new_ref('BP');
    insert into public.payslips(ref, agent_id, period, amount, snapshot, rule_version, validated_by, validated_by_name)
    select v_ref, x.agent_id, p_period, (x.calc ->> 'brut')::bigint,
      x.calc || jsonb_build_object('agent', jsonb_build_object('nom', x.agent_name, 'matricule', a.matricule, 'discordId', a.discord_id,
        'grade', (select name from public.grades where id = a.grade_id), 'service', (select name from public.services where id = a.service_id)),
        'periode', p_period, 'debut', private.period_monday(p_period), 'fin', private.period_monday(p_period) + 6),
      r.version, auth.uid(), private.actor_name()
    from public.agents a where a.id = x.agent_id returning id into v_id;
    perform private.audit('payslip_validate', 'payslips', v_id::text, null, x.calc, 'paie');
    perform private.notify(p.id, 'paie', 'Bulletin de paie ' || p_period || ' disponible', null, '/mes-bulletins', 'normal', 'payslips', v_id::text)
      from public.agents a join public.profiles p on p.discord_id = a.discord_id where a.id = x.agent_id;
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.pay_mark_paid(p_ids uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_perm('paie.pay');
  update public.payslips set status = 'paye', paid_by = auth.uid(), paid_by_name = private.actor_name(), paid_at = now()
  where id = any(p_ids) and status = 'valide';
  get diagnostics n = row_count;
  perform private.audit('payslip_paid', 'payslips', array_to_string(p_ids, ','), null, jsonb_build_object('count', n), 'paie');
  return n;
end $$;

-- Correction : nouvelle version calculée sur les nouvelles heures, l'ancienne est conservée (« remplacé »).
create or replace function public.pay_correct(p_payslip uuid, p_hours numeric, p_bonus bigint, p_bonus_reason text,
  p_deduction bigint, p_deduction_reason text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare old public.payslips; r public.pay_rule_versions := private.current_pay_rules(); v_rate jsonb; v_calc jsonb; v_id uuid;
begin
  perform private.require_perm('paie.validate');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de correction obligatoire' using errcode = '22023'; end if;
  if coalesce(p_bonus, 0) > 0 and coalesce(trim(p_bonus_reason), '') = '' then raise exception 'Motif du bonus obligatoire' using errcode = '22023'; end if;
  if coalesce(p_deduction, 0) > 0 and coalesce(trim(p_deduction_reason), '') = '' then raise exception 'Motif de la retenue obligatoire' using errcode = '22023'; end if;
  select * into old from public.payslips where id = p_payslip and status in ('valide', 'paye') for update;
  if old.id is null then raise exception 'Bulletin introuvable ou déjà remplacé' using errcode = 'P0002'; end if;
  -- Le taux du bulletin d'origine est conservé : pas d'effet rétroactif d'un changement de taux.
  v_rate := jsonb_build_object('taux', (old.snapshot ->> 'taux')::numeric, 'source', old.snapshot ->> 'tauxSource');
  v_calc := private.compute_pay(r.params, p_hours, (v_rate ->> 'taux')::numeric, p_bonus, p_deduction)
    || jsonb_build_object('bonusMotif', p_bonus_reason, 'retenueMotif', p_deduction_reason, 'tauxSource', v_rate ->> 'source', 'regles', r.version,
       'agent', old.snapshot -> 'agent', 'periode', old.period, 'debut', old.snapshot -> 'debut', 'fin', old.snapshot -> 'fin');
  update public.payslips set status = 'remplace' where id = old.id;
  insert into public.payslips(ref, agent_id, period, version, supersedes_id, amount, snapshot, rule_version, correction_reason, validated_by, validated_by_name)
  values (old.ref, old.agent_id, old.period, old.version + 1, old.id, (v_calc ->> 'brut')::bigint, v_calc, r.version, p_reason, auth.uid(), private.actor_name())
  returning id into v_id;
  perform private.audit('payslip_correct', 'payslips', v_id::text, old.snapshot, v_calc, 'paie', p_reason);
  return v_id;
exception when unique_violation then
  raise exception 'Correction concurrente détectée : rechargez la page' using errcode = '40001';
end $$;

create or replace function public.pay_rules_publish(p_params jsonb, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare v int; cur jsonb := (private.current_pay_rules()).params;
begin
  perform private.require_perm('paie.rules');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  p_params := coalesce(cur, '{}'::jsonb) || p_params;
  perform private.validate_pay_params(p_params);
  if p_params is not distinct from cur then raise exception 'Aucune modification' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v from public.pay_rule_versions;
  insert into public.pay_rule_versions(version, params, reason, created_by) values (v, p_params, p_reason, auth.uid());
  perform private.audit('pay_rules_publish', 'pay_rule_versions', v::text, cur, p_params, 'paie', p_reason);
  return v;
end $$;

-- Bulletin : le ref reste celui de la v1 ; la contrainte d'unicité porte sur (ref, version).
alter table public.payslips drop constraint payslips_ref_key;
create unique index payslips_ref_version_uq on public.payslips(ref, version);

-- File PDF (Edge Function generate-hr-pdf)
create or replace function public.payslip_pdf_pending(p_limit int default 10)
returns setof public.payslips language sql stable security definer set search_path = '' as $$
  select * from public.payslips where pdf_status in ('pending', 'failed') order by created_at limit p_limit
$$;
create or replace function public.payslip_pdf_result(p_id uuid, p_path text, p_error text)
returns void language sql security definer set search_path = '' as $$
  update public.payslips set pdf_status = case when p_error is null then 'generated' else 'failed' end, pdf_path = coalesce(p_path, pdf_path) where id = p_id
$$;
revoke all on function public.payslip_pdf_pending(int), public.payslip_pdf_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.payslip_pdf_pending(int), public.payslip_pdf_result(uuid, text, text) to service_role;

-- -----------------------------------------------------------------------------
-- RLS : services de paie ; l'agent voit ses heures et ses bulletins.
-- -----------------------------------------------------------------------------
alter table public.pay_rule_versions enable row level security;
alter table public.pay_hours enable row level security;
alter table public.pay_hours_history enable row level security;
alter table public.payslips enable row level security;
revoke all on public.pay_rule_versions, public.pay_hours, public.pay_hours_history, public.payslips from anon, authenticated;
grant select on public.pay_rule_versions, public.pay_hours, public.pay_hours_history, public.payslips to authenticated;

create or replace function private.is_my_agent_id(p_agent uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.agents a where a.id = p_agent and private.is_my_agent(a.discord_id))
$$;

create policy pay_rules_read on public.pay_rule_versions for select to authenticated
  using (private.has_any_perm(array['paie.rules', 'paie.read', 'paie.validate', 'paie.hours']));
create policy pay_hours_staff on public.pay_hours for select to authenticated using (private.has_any_perm(array['paie.hours', 'paie.read', 'paie.validate']));
create policy pay_hours_self on public.pay_hours for select to authenticated using (private.is_my_agent_id(agent_id));
create policy pay_hist_staff on public.pay_hours_history for select to authenticated using (private.has_any_perm(array['paie.hours', 'paie.read', 'paie.validate']));
create policy payslips_staff on public.payslips for select to authenticated using (private.has_any_perm(array['paie.read', 'paie.validate', 'paie.pay']));
create policy payslips_self on public.payslips for select to authenticated using (private.is_my_agent_id(agent_id));

grant execute on function public.pay_set_hours(uuid, text, numeric, text, bigint, text, bigint, text, text), public.pay_preview(text),
  public.pay_validate(text, uuid[]), public.pay_mark_paid(uuid[]),
  public.pay_correct(uuid, numeric, bigint, text, bigint, text, text), public.pay_rules_publish(jsonb, text) to authenticated;
