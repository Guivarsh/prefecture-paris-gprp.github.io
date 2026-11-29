-- =============================================================================
-- 0022 — Semaines dispensées : les Finances publiques peuvent rendre une semaine
-- facultative pour une entreprise (déclaration faite ailleurs, pas de dirigeant…).
-- Aucune relance, aucune « déclaration manquante », aucune majoration : la
-- déclaration passe à la semaine suivante. Dispense révocable, historisée.
-- =============================================================================
create table public.company_period_waivers (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  period text not null check (period ~ '^[0-9]{4}-S[0-9]{2}$'),
  reason text not null check (length(trim(reason)) between 2 and 500),
  legacy_id text unique,
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by_name text,
  revoke_reason text
);
create unique index company_period_waivers_active on public.company_period_waivers(company_id, period) where revoked_at is null;
create trigger company_period_waivers_nodelete before delete on public.company_period_waivers for each row execute function private.forbid_delete();

create or replace function public.company_waive_period(p_company uuid, p_period text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  if not private.has_any_perm(array['finance.declarations', 'companies.manage']) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  perform private.period_monday(p_period);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select name into v_name from public.companies where id = p_company;
  if v_name is null then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if exists (select 1 from public.tax_declarations where company_id = p_company and period = p_period and status in ('submitted', 'validated')) then
    raise exception 'Une déclaration existe déjà pour cette semaine' using errcode = '22023';
  end if;
  if exists (select 1 from public.company_period_waivers where company_id = p_company and period = p_period and revoked_at is null) then
    raise exception 'Cette semaine est déjà dispensée' using errcode = '23505';
  end if;
  insert into public.company_period_waivers(company_id, period, reason, created_by, created_by_name)
  values (p_company, p_period, trim(p_reason), auth.uid(), private.actor_name()) returning id into v_id;
  perform private.audit('company_period_waive', 'company_period_waivers', v_id::text, null,
    jsonb_build_object('company_id', p_company, 'period', p_period), 'fiscalite', p_reason);
  perform private.notify_company(p_company, 'fiscalite', 'Semaine ' || p_period || ' dispensée de déclaration', '/entreprise/' || p_company, 'normal', 'waive-' || v_id);
  return v_id;
end $$;

create or replace function public.company_waiver_revoke(p_waiver uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare w public.company_period_waivers;
begin
  if not private.has_any_perm(array['finance.declarations', 'companies.manage']) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into w from public.company_period_waivers where id = p_waiver for update;
  if w.id is null or w.revoked_at is not null then raise exception 'Dispense introuvable ou déjà retirée' using errcode = 'P0002'; end if;
  update public.company_period_waivers set revoked_at = now(), revoked_by_name = private.actor_name(), revoke_reason = trim(p_reason) where id = p_waiver;
  perform private.audit('company_period_waiver_revoke', 'company_period_waivers', p_waiver::text, to_jsonb(w), null, 'fiscalite', p_reason);
end $$;

create or replace function public.fiscal_tick(p_now timestamptz default now())
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  r public.tax_rule_versions := private.current_tax_rules();
  v_period text; v_deadline timestamptz; v_open timestamptz; v_reminder timestamptz; v_hour int;
  c record; n_open int := 0; n_remind int := 0; n_missing int := 0;
begin
  if r.id is null then return jsonb_build_object('skipped', 'aucune règle fiscale'); end if;
  -- Période à déclarer = semaine précédente (Europe/Paris)
  v_period := private.period_add(private.period_of(p_now), -1);
  v_open := (private.period_monday(v_period) + 7)::timestamp at time zone 'Europe/Paris';
  v_deadline := private.period_deadline(v_period, (r.params ->> 'delaiJours')::int);
  v_hour := coalesce((r.params -> 'rappelEcheance' ->> 'heure')::int, 18);
  v_reminder := (v_deadline - interval '1 day')::timestamptz;
  v_reminder := ((v_reminder at time zone 'Europe/Paris')::date + make_time(v_hour, 0, 0))::timestamp at time zone 'Europe/Paris';

  for c in
    select co.id, co.name from public.companies co
    where co.active
      and coalesce(co.activity_start_period, private.period_of(co.created_at)) <= v_period
      and v_period >= coalesce(r.params ->> 'debutSuivi', '0000-S00')
      -- Pas de rappel pour une entreprise frappée d'une fermeture active
      and not exists (select 1 from public.company_sanctions s where s.company_id = co.id and s.kind = 'fermeture' and s.status in ('active', 'contestee'))
  loop
    if exists (select 1 from public.tax_declarations d where d.company_id = c.id and d.period = v_period and d.status in ('submitted', 'validated')) then
      continue;
    end if;
    -- Semaine dispensée par les Finances publiques : ni rappel, ni « manquante ».
    if exists (select 1 from public.company_period_waivers w where w.company_id = c.id and w.period = v_period and w.revoked_at is null) then
      continue;
    end if;
    if p_now >= v_open and p_now < v_deadline then
      perform private.enqueue_discord('periode_ouverte', 'open-' || c.id || '-' || v_period, c.id,
        'La période de déclaration ' || v_period || ' est ouverte jusqu''au ' ||
        to_char(v_deadline at time zone 'Europe/Paris' - interval '1 minute', 'DD/MM à HH24"h"MI') || ' (heure de Paris).', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Période ' || v_period || ' ouverte à la déclaration', '/entreprise/' || c.id, 'normal', 'open-' || v_period);
      n_open := n_open + 1;
    end if;
    if coalesce((r.params -> 'rappelEcheance' ->> 'actif')::boolean, true) and p_now >= v_reminder and p_now < v_deadline then
      perform private.enqueue_discord('rappel_echeance', 'remind-' || c.id || '-' || v_period, c.id,
        'Rappel : la déclaration ' || v_period || ' doit être déposée avant ce soir 23h59 (heure de Paris).', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Rappel : échéance de déclaration ' || v_period, '/entreprise/' || c.id, 'high', 'remind-' || v_period);
      n_remind := n_remind + 1;
    end if;
    if p_now >= v_deadline then
      perform private.enqueue_discord('declaration_manquante', 'missing-' || c.id || '-' || v_period, c.id,
        'La déclaration ' || v_period || ' n''a pas été déposée dans le délai. Un dépôt tardif entraîne la majoration prévue.', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Déclaration ' || v_period || ' manquante', '/entreprise/' || c.id, 'urgent', 'missing-' || v_period);
      perform private.notify_perm('finance.declarations', 'fiscalite', 'Déclaration manquante : ' || c.name || ' (' || v_period || ')',
        null, '/entreprise/' || c.id, 'normal', 'companies', c.id::text, 'missing-' || c.id || '-' || v_period);
      n_missing := n_missing + 1;
    end if;
  end loop;
  return jsonb_build_object('period', v_period, 'opened', n_open, 'reminded', n_remind, 'missing', n_missing);
end $$;

create or replace function public.company_tax_overview(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.tax_rule_versions := private.current_tax_rules(); v_period text; v_exo jsonb; v_due bigint;
begin
  if not private.can_read_company(p_company) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  v_period := private.period_add(private.period_of(now()), -1);
  v_exo := private.exemption_for(p_company, v_period, r.params, false);
  select coalesce(sum(amount), 0) into v_due from public.tax_assessments where company_id = p_company and status = 'a_payer';
  return jsonb_build_object(
    'period', v_period,
    'deadline', private.period_deadline(v_period, (r.params ->> 'delaiJours')::int),
    'declared', exists (select 1 from public.tax_declarations where company_id = p_company and period = v_period and status in ('submitted', 'validated'))
      or exists (select 1 from public.company_period_waivers where company_id = p_company and period = v_period and revoked_at is null),
    'waived', exists (select 1 from public.company_period_waivers where company_id = p_company and period = v_period and revoked_at is null),
    'exemption', v_exo,
    'rules', jsonb_build_object('version', r.version, 'baremeIS', r.params -> 'baremeIS', 'baremeCot', r.params -> 'baremeCot',
      'baremeCotBase', r.params ->> 'baremeCotBase', 'majoration', r.params -> 'majoration', 'delaiJours', r.params -> 'delaiJours',
      'delaiPaiementJours', r.params -> 'delaiPaiementJours'),
    'amountDue', v_due,
    'activeEmployees', (select count(*) from public.company_employees where company_id = p_company and left_at is null),
    'weeklyPayroll', (select coalesce(sum(weekly_salary), 0) from public.company_employees where company_id = p_company and left_at is null));
end $$;

alter table public.company_period_waivers enable row level security;
revoke all on public.company_period_waivers from anon, authenticated;
grant select on public.company_period_waivers to authenticated;
create policy waivers_read on public.company_period_waivers for select to authenticated using (private.can_read_company(company_id));
grant execute on function public.company_waive_period(uuid, text, text), public.company_waiver_revoke(uuid, text) to authenticated;
