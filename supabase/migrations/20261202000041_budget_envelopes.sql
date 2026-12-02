-- =============================================================================
-- 0041 — Enveloppes budgétaires séparées des comptes bancaires.
--
-- * Le compte bancaire d'un service (ou de la Préfecture) est un solde unique :
--   le registre budget_movements ne porte plus d'enveloppe.
-- * Les enveloppes (Salaires, Moyens…) sont des plafonds alloués à la main par
--   les finances, tenus dans leur propre registre immuable
--   (budget_envelope_movements) : allocation, réduction, demande accordée,
--   salaires versés, correction.
-- * Une demande accordée est prélevée sur l'enveloppe Salaires (nature
--   « salaires ») ou Moyens (toute autre nature) du service. Au choix de la
--   personne qui décide, le montant accordé est en plus viré du compte de la
--   Préfecture vers le compte du service.
-- * Les salaires versés débitent le compte de la Préfecture et son enveloppe
--   Salaires.
-- =============================================================================

create table public.budget_envelope_movements (
  id uuid primary key default gen_random_uuid(),
  envelope_id uuid not null references public.budget_envelopes(id),
  account_id uuid not null references public.budget_accounts(id),
  amount bigint not null check (amount <> 0),
  kind text not null check (kind in ('allocation', 'reduction', 'demande', 'salaires', 'correction', 'reprise')),
  label text not null,
  request_id uuid references public.budget_requests(id),
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index budget_envelope_movements_env_idx on public.budget_envelope_movements(envelope_id, created_at desc);
create trigger budget_envelope_movements_nodelete before delete on public.budget_envelope_movements for each row execute function private.forbid_delete();
create trigger budget_envelope_movements_noupdate before update on public.budget_envelope_movements for each row execute function private.forbid_update();
alter table public.budget_envelope_movements enable row level security;
revoke all on public.budget_envelope_movements from anon, authenticated;
grant select on public.budget_envelope_movements to authenticated;
create policy bem_read on public.budget_envelope_movements for select to authenticated using (private.can_read_budget(account_id));

alter table public.budget_requests add column paid_from_prefecture boolean;

-- Reprise : les soldes déjà répartis deviennent le solde de départ des enveloppes.
insert into public.budget_envelope_movements(envelope_id, account_id, amount, kind, label, created_by_name)
select m.envelope_id, m.account_id, sum(m.amount)::bigint, 'reprise', 'Reprise du solde de l''enveloppe', 'Système'
from public.budget_movements m where m.envelope_id is not null group by m.envelope_id, m.account_id having sum(m.amount) <> 0;

-- -----------------------------------------------------------------------------
-- Soldes
-- -----------------------------------------------------------------------------
-- Solde bancaire : toujours le compte entier (les enveloppes n'y figurent plus).
create or replace function private.budget_balance(p_account uuid, p_envelope uuid default null, p_whole boolean default false)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.budget_movements where account_id = p_account
$$;

create or replace function private.envelope_balance(p_envelope uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.budget_envelope_movements where envelope_id = p_envelope
$$;

create or replace function private.envelope_name(p_envelope uuid)
returns text language sql stable security definer set search_path = '' as $$
  select a.name || ' · ' || e.name from public.budget_envelopes e join public.budget_accounts a on a.id = e.account_id where e.id = p_envelope
$$;

create or replace function private.envelope_write(p_envelope uuid, p_amount bigint, p_kind text, p_label text,
  p_request uuid default null, p_allow_negative boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes; v_bal bigint; v_id uuid;
begin
  select * into e from public.budget_envelopes where id = p_envelope for update;
  if e.id is null then raise exception 'Enveloppe introuvable' using errcode = 'P0002'; end if;
  if p_amount < 0 and not coalesce(p_allow_negative, false) then
    v_bal := private.envelope_balance(e.id);
    if v_bal + p_amount < 0 then
      raise exception 'Enveloppe insuffisante (%) : % disponibles, % nécessaires', private.envelope_name(e.id), private.euro(v_bal), private.euro(-p_amount)
        using errcode = '22023', hint = 'envelope';
    end if;
  end if;
  insert into public.budget_envelope_movements(envelope_id, account_id, amount, kind, label, request_id, created_by, created_by_name)
  values (e.id, e.account_id, p_amount, p_kind, p_label, p_request, auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

create or replace function private.budget_name(p_account uuid, p_envelope uuid)
returns text language sql stable security definer set search_path = '' as $$
  select a.name from public.budget_accounts a where a.id = p_account
$$;

-- Écriture bancaire : plus d'enveloppe, contrôle du solde du compte.
create or replace function private.budget_write(p_account uuid, p_envelope uuid, p_amount bigint, p_kind text, p_label text,
  p_ref text default null, p_transfer uuid default null, p_request uuid default null, p_forecast uuid default null,
  p_allow_overdraft boolean default false, p_effective date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_bal bigint;
begin
  if not exists (select 1 from public.budget_accounts where id = p_account) then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_amount < 0 and not coalesce(p_allow_overdraft, false) then
    v_bal := private.budget_balance(p_account);
    if v_bal + p_amount < 0 then
      raise exception 'Solde insuffisant sur le compte %, % disponibles, % nécessaires', private.budget_name(p_account, null), private.euro(v_bal), private.euro(-p_amount)
        using errcode = '22023', hint = 'overdraft';
    end if;
  end if;
  insert into public.budget_movements(account_id, envelope_id, amount, kind, label, ref, transfer_id, request_id, forecast_id, effective_on, created_by, created_by_name)
  values (p_account, null, p_amount, p_kind, p_label, p_ref, p_transfer, p_request, p_forecast,
    coalesce(p_effective, (now() at time zone 'Europe/Paris')::date), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

create or replace function private.envelopes_json(p_account uuid, p_only_active boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'kind', e.kind, 'active', e.active,
      'balance', private.envelope_balance(e.id),
      'allocated', (select coalesce(sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('allocation', 'reduction', 'reprise', 'correction')),
      'consumed', (select coalesce(-sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('demande', 'salaires')),
      'pending', (select coalesce(sum(r.amount), 0) from public.budget_requests r where r.account_id = e.account_id and r.status in ('recue', 'precisions')
        and e.kind = case when r.nature = 'salaires' then 'salaires' else 'moyens' end))
    order by e.sort_order, e.name), '[]'::jsonb)
  from public.budget_envelopes e where e.account_id = p_account and (e.active or not p_only_active)
$$;

create or replace function public.budget_account_summary(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.budget_accounts;
begin
  if not private.can_read_budget(p_account) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into a from public.budget_accounts where id = p_account;
  if a.id is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  return jsonb_build_object(
    'id', a.id, 'code', a.code, 'name', a.name, 'kind', a.kind, 'active', a.active, 'discordRoleId', a.discord_role_id,
    'hasWebhook', a.webhook_url is not null,
    'total', private.budget_balance(a.id),
    'unallocated', private.budget_balance(a.id),
    'envelopes', private.envelopes_json(a.id, false),
    'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions')),
    'members', case when private.has_any_perm(array['budget.manage']) or private.is_budget_member(a.id, 'responsable') then
      coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'discordId', m.discord_id, 'role', m.role, 'since', m.created_at) order by m.role, m.name)
        from public.budget_account_members m where m.account_id = a.id and m.revoked_at is null), '[]'::jsonb) end);
end $$;

create or replace function public.budget_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'kind', a.kind, 'active', a.active,
      'total', private.budget_balance(a.id), 'unallocated', private.budget_balance(a.id),
      'envelopes', private.envelopes_json(a.id, true),
      'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions')),
      'urgentRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions') and r.urgency = 'urgente'))
    order by a.sort_order, a.name) from public.budget_accounts a), '[]'::jsonb);
end $$;

-- -----------------------------------------------------------------------------
-- Gestion des enveloppes (budget.manage)
-- -----------------------------------------------------------------------------
create or replace function public.budget_envelope_save(p_id uuid, p_account uuid, p_name text, p_kind text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.budget_envelopes(account_id, name, kind) values (p_account, trim(p_name), coalesce(p_kind, 'autre')) returning id into v_id;
  else
    if not coalesce(p_active, true) and private.envelope_balance(v_id) <> 0 then
      raise exception 'Ramenez l''enveloppe à 0 avant de la désactiver' using errcode = '22023';
    end if;
    update public.budget_envelopes set name = trim(p_name), kind = coalesce(p_kind, kind), active = coalesce(p_active, true) where id = v_id;
    if not found then raise exception 'Enveloppe introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('budget_envelope_save', 'budget_envelopes', v_id::text, null, jsonb_build_object('name', p_name, 'kind', p_kind, 'active', p_active), 'budget');
  return v_id;
end $$;

-- Allocation (p_amount > 0) ou réduction (p_amount < 0, jamais sous 0).
create or replace function public.budget_envelope_adjust(p_envelope uuid, p_amount bigint, p_label text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes; v_id uuid; v_label text := nullif(trim(coalesce(p_label, '')), '');
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) = 0 then raise exception 'Montant non nul requis' using errcode = '22023'; end if;
  select * into e from public.budget_envelopes where id = p_envelope;
  if e.id is null then raise exception 'Enveloppe introuvable' using errcode = 'P0002'; end if;
  if not e.active then raise exception 'Enveloppe désactivée' using errcode = '22023'; end if;
  v_label := coalesce(v_label, case when p_amount > 0 then 'Allocation' else 'Réduction' end);
  v_id := private.envelope_write(e.id, p_amount, case when p_amount > 0 then 'allocation' else 'reduction' end, v_label);
  perform private.audit('budget_envelope_adjust', 'budget_envelope_movements', v_id::text, null,
    jsonb_build_object('envelope', private.envelope_name(e.id), 'amount', p_amount), 'budget', v_label);
  perform private.budget_event('budget_mouvement', 'env-' || v_id, e.account_id, '/budget/compte/' || e.account_id,
    jsonb_build_object('operation', case when p_amount > 0 then 'Enveloppe allouée' else 'Enveloppe réduite' end, 'montant', private.euro(abs(p_amount)),
      'enveloppe', private.envelope_name(e.id), 'libelle', v_label), null);
  return v_id;
end $$;

-- Toutes les enveloppes, compte par compte (finances).
create or replace function public.budget_envelopes_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name, 'kind', a.kind, 'active', a.active,
      'total', private.budget_balance(a.id), 'envelopes', private.envelopes_json(a.id, true))
    order by a.sort_order, a.name) from public.budget_accounts a where a.active), '[]'::jsonb);
end $$;

-- Ajout / retrait : le paramètre d'enveloppe est ignoré (compte bancaire).
create or replace function public.budget_transfer(p_from_account uuid, p_from_envelope uuid, p_to_account uuid, p_to_envelope uuid,
  p_amount bigint, p_label text, p_allow_overdraft boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_t uuid := gen_random_uuid(); v_label text := coalesce(nullif(trim(p_label), ''), 'Transfert');
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  if p_from_account = p_to_account then
    raise exception 'Origine et destination identiques : les enveloppes se gèrent depuis la page Enveloppes' using errcode = '22023';
  end if;
  perform private.budget_write(p_from_account, null, -p_amount, 'transfert', v_label || ' → ' || private.budget_name(p_to_account, null), null, v_t, null, null, p_allow_overdraft);
  perform private.budget_write(p_to_account, null, p_amount, 'transfert', v_label || ' ← ' || private.budget_name(p_from_account, null), null, v_t);
  perform private.audit('budget_transfer', 'budget_movements', v_t::text, null,
    jsonb_build_object('from', private.budget_name(p_from_account, null), 'to', private.budget_name(p_to_account, null), 'amount', p_amount), 'budget', p_label);
  perform private.budget_event('budget_mouvement', 'mvt-' || v_t, p_to_account, '/budget/compte/' || p_to_account,
    jsonb_build_object('operation', 'Fonds reçus', 'montant', private.euro(p_amount), 'enveloppe', private.budget_name(p_to_account, null), 'libelle', v_label), null);
  return v_t;
end $$;

-- -----------------------------------------------------------------------------
-- Décision sur une demande : prélèvement sur l'enveloppe du service et,
-- si p_pay, virement du compte de la Préfecture vers le compte du service.
-- -----------------------------------------------------------------------------
drop function public.budget_request_decide(uuid, jsonb, text, uuid, boolean);
create function public.budget_request_decide(p_request uuid, p_lines jsonb, p_comment text default null,
  p_envelope uuid default null, p_allow_overdraft boolean default false, p_pay boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_dec jsonb := '[]'::jsonb; i int; asked jsonb; got jsonb; v_q bigint; v_p bigint; v_total bigint := 0;
  v_status text; v_env uuid; v_full boolean := true; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture');
  v_paid boolean := false; v_t uuid := gen_random_uuid(); v_label text;
begin
  perform private.require_perm('budget.decide');
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null or r.status not in ('recue', 'precisions') then raise exception 'Demande introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) <> jsonb_array_length(r.lines) then
    raise exception 'Une décision par article demandé est attendue' using errcode = '22023';
  end if;
  for i in 0 .. jsonb_array_length(r.lines) - 1 loop
    asked := r.lines -> i; got := p_lines -> i;
    v_q := coalesce((got ->> 'quantite')::bigint, 0); v_p := coalesce((got ->> 'prixUnitaire')::bigint, (asked ->> 'prixUnitaire')::bigint);
    if v_q < 0 or v_p < 0 then raise exception 'Quantités et prix positifs requis' using errcode = '22023'; end if;
    if v_q > (asked ->> 'quantite')::bigint then raise exception 'Quantité accordée supérieure à la demande (%)', asked ->> 'designation' using errcode = '22023'; end if;
    if v_q < (asked ->> 'quantite')::bigint or v_p < (asked ->> 'prixUnitaire')::bigint then v_full := false; end if;
    v_dec := v_dec || jsonb_build_object('designation', asked ->> 'designation', 'quantiteDemandee', (asked ->> 'quantite')::bigint,
      'prixDemande', (asked ->> 'prixUnitaire')::bigint, 'quantite', v_q, 'prixUnitaire', v_p, 'motif', nullif(trim(coalesce(got ->> 'motif', '')), ''));
    v_total := v_total + v_q * v_p;
  end loop;
  v_status := case when v_total = 0 then 'refusee' when v_full then 'accordee' else 'partielle' end;
  if v_status <> 'accordee' and coalesce(trim(p_comment), '') = '' and not exists (select 1 from jsonb_array_elements(v_dec) x where x ->> 'motif' is not null) then
    raise exception 'Motif obligatoire pour un refus ou un accord partiel' using errcode = '22023';
  end if;
  if v_total > 0 then
    v_env := coalesce(p_envelope, (select id from public.budget_envelopes where account_id = r.account_id and active
      and kind = case when r.nature = 'salaires' then 'salaires' else 'moyens' end order by sort_order limit 1));
    if v_env is null or not exists (select 1 from public.budget_envelopes where id = v_env and account_id = r.account_id) then
      raise exception 'Le service n''a pas d''enveloppe % active', case when r.nature = 'salaires' then 'Salaires' else 'Moyens' end using errcode = 'P0002';
    end if;
    v_label := 'Demande ' || r.ref || ' — ' || r.object;
    perform private.envelope_write(v_env, -v_total, 'demande', v_label, r.id, p_allow_overdraft);
    if coalesce(p_pay, true) and v_pref is not null and r.account_id <> v_pref then
      perform private.budget_write(v_pref, null, -v_total, 'demande', v_label || ' → ' || private.budget_name(r.account_id, null), r.ref, v_t, r.id, null, p_allow_overdraft);
      perform private.budget_write(r.account_id, null, v_total, 'demande', v_label, r.ref, v_t, r.id);
      v_paid := true;
    end if;
  end if;
  update public.budget_requests set status = v_status, decision_lines = v_dec, amount_granted = v_total, decision_comment = nullif(trim(coalesce(p_comment, '')), ''),
    envelope_id = v_env, paid_from_prefecture = case when v_total > 0 then v_paid end,
    decided_by = auth.uid(), decided_by_name = private.actor_name(), decided_at = now()
  where id = r.id;
  perform private.audit('budget_request_decide', 'budget_requests', r.id::text, null,
    jsonb_build_object('status', v_status, 'granted', v_total, 'paidFromPrefecture', v_paid), 'budget', p_comment);
  perform private.budget_notify_members(r.account_id, 'Décision sur ' || r.ref || ' : ' || case v_status when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' else 'refusée' end,
    '/budget/demande/' || r.id, 'dm-decide-' || r.id);
  perform private.budget_document('decision', r.account_id, r.id, null);
  return v_status;
end $$;

-- -----------------------------------------------------------------------------
-- Salaires versés : compte de la Préfecture + son enveloppe Salaires.
-- -----------------------------------------------------------------------------
create or replace function public.pay_mark_paid(p_ids uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare n int; v_ids uuid[]; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture'); v_env uuid; per record; v_lines jsonb; v_before bigint;
  v_label text;
begin
  perform private.require_perm('paie.pay');
  with u as (
    update public.payslips set status = 'paye', paid_by = auth.uid(), paid_by_name = private.actor_name(), paid_at = now()
    where id = any(p_ids) and status = 'valide' returning id
  ) select coalesce(array_agg(id), '{}') into v_ids from u;
  n := coalesce(array_length(v_ids, 1), 0);
  perform private.audit('payslip_paid', 'payslips', array_to_string(p_ids, ','), null, jsonb_build_object('count', n), 'paie');
  if n = 0 or v_pref is null then return n; end if;
  v_env := (select id from public.budget_envelopes where account_id = v_pref and kind = 'salaires' and active order by sort_order limit 1);
  for per in select ps.period, sum(ps.amount)::bigint as total, count(*) as nb from public.payslips ps where ps.id = any(v_ids) group by ps.period loop
    v_label := 'Salaires versés — ' || per.period;
    v_before := case when v_env is not null then private.envelope_balance(v_env) else private.budget_balance(v_pref) end;
    perform private.budget_write(v_pref, null, -per.total, 'salaires', v_label, 'PY-' || replace(per.period, '-', ''), null, null, null, true);
    if v_env is not null then perform private.envelope_write(v_env, -per.total, 'salaires', v_label, null, true); end if;
    select jsonb_agg(jsonb_build_object('nom', coalesce(ps.snapshot -> 'agent' ->> 'nom', a.first_name || ' ' || upper(a.last_name)),
        'detail', concat_ws(' · ', ps.snapshot -> 'agent' ->> 'grade', nullif(lower(coalesce(ps.snapshot ->> 'primeNom', '')), ''),
          case when (ps.snapshot ->> 'plafonne')::boolean then 'plafond de ' || private.euro((ps.snapshot ->> 'payeMax')::bigint) end),
        'heures', (ps.snapshot ->> 'heuresPayees')::numeric, 'taux', (ps.snapshot ->> 'taux')::bigint, 'prime', coalesce((ps.snapshot ->> 'prime')::bigint, 0),
        'verse', ps.amount) order by ps.amount desc)
      into v_lines
    from public.payslips ps join public.agents a on a.id = ps.agent_id where ps.id = any(v_ids) and ps.period = per.period;
    perform private.budget_document('etat_paye', v_pref, null, jsonb_build_object('ref', 'PY-' || replace(per.period, '-', '') || '-' || to_char(now(), 'HH24MI'),
      'period', per.period, 'service', 'Préfecture', 'lines', v_lines, 'agentsCount', per.nb, 'total', per.total,
      'primes', (select coalesce(sum((ps.snapshot ->> 'prime')::bigint), 0) from public.payslips ps where ps.id = any(v_ids) and ps.period = per.period),
      'envelopeBefore', v_before, 'envelopeAfter', v_before - per.total, 'paidAt', now(), 'paidBy', private.actor_name()));
  end loop;
  return n;
end $$;

-- Sauvegarde complète : + registre des enveloppes.
create or replace function public.admin_full_backup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t text; out jsonb := '{}'::jsonb; rows jsonb;
begin
  perform private.require_perm('admin.backup');
  foreach t in array array['services', 'grades', 'agents', 'companies', 'company_leaders', 'company_access', 'company_employees', 'tax_rule_versions', 'tax_declarations',
    'tax_assessments', 'company_penalties', 'company_payments', 'company_sanctions', 'company_charges', 'company_balances', 'pay_rule_versions', 'pay_hours', 'payslips',
    'contract_template_versions', 'contracts', 'contract_versions', 'contract_signatures', 'appointments', 'hr_absences', 'budget_accounts', 'budget_envelopes',
    'budget_movements', 'budget_envelope_movements', 'budget_requests', 'budget_contracts', 'budget_forecasts', 'announcements', 'rules_sections', 'org_units', 'org_members', 'doc_templates',
    'doc_template_versions', 'generated_documents', 'tasks', 'job_openings', 'applications', 'trainings', 'agent_trainings', 'evaluations', 'licence_types',
    'licence_requests', 'tax_controls', 'settings_versions', 'permissions', 'grade_permissions', 'service_permissions', 'user_permissions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into rows;
    out := out || jsonb_build_object(t, rows);
  end loop;
  perform private.audit('admin_full_backup', 'export', 'complete', null, null, 'admin');
  return jsonb_build_object('generated_at', now(), 'tables', out);
end $$;

grant execute on function public.budget_envelope_adjust(uuid, bigint, text), public.budget_envelopes_overview(),
  public.budget_request_decide(uuid, jsonb, text, uuid, boolean, boolean) to authenticated;
