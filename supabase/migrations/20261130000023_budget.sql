-- =============================================================================
-- 0023 — Budget des services publics.
--
-- * Un compte par service public (Police nationale, Gendarmerie, SAMU…) et un
--   compte Préfecture. Chaque compte est réparti en enveloppes (Salaires,
--   Moyens, et d'autres au besoin) ; l'argent non réparti reste « non réparti ».
-- * Tout mouvement est une écriture immuable (registre) : dépôt, retrait,
--   transfert entre comptes, répartition entre enveloppes, demande accordée,
--   prévision validée, salaires versés. Le solde est la somme des écritures.
-- * Prévisions : impôts des entreprises à encaisser, échéances des contrats
--   (hebdomadaires ou mensuels) et prévisions manuelles. Une prévision n'est
--   JAMAIS appliquée automatiquement : un agent des finances la valide.
-- * Demandes de moyens des services (articles, priorité, justification) :
--   reçue → précisions demandées ↔ réponse → accordée / partielle / refusée.
-- * Bulletins (demande, décision, état de paye) produits en image par l'Edge
--   Function budget-docs, archivés et envoyés sur Discord (webhook réglable).
-- =============================================================================

insert into public.permissions(code, category, label, sensitive) values
  ('budget.read', 'Budget', 'Consulter tous les comptes budgétaires et les demandes', false),
  ('budget.manage', 'Budget', 'Gérer les fonds, enveloppes, contrats, prévisions et accès des services', true),
  ('budget.decide', 'Budget', 'Traiter les demandes de moyens (accorder, refuser, demander des précisions)', true)
on conflict (code) do nothing;

-- -----------------------------------------------------------------------------
-- Comptes, enveloppes, membres
-- -----------------------------------------------------------------------------
create table public.budget_accounts (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9-]{2,40}$'),
  name text not null unique check (length(trim(name)) between 2 and 80),
  kind text not null default 'service' check (kind in ('prefecture', 'service')),
  active boolean not null default true,
  discord_role_id text check (discord_role_id is null or discord_role_id ~ '^[0-9]{5,25}$'),
  webhook_url text check (webhook_url is null or webhook_url ~ '^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,200}$'),
  sort_order int not null default 100,
  created_at timestamptz not null default now()
);
create unique index budget_accounts_one_prefecture on public.budget_accounts(kind) where kind = 'prefecture';

create table public.budget_envelopes (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.budget_accounts(id),
  name text not null check (length(trim(name)) between 2 and 60),
  kind text not null default 'autre' check (kind in ('salaires', 'moyens', 'autre')),
  active boolean not null default true,
  sort_order int not null default 100,
  created_at timestamptz not null default now(),
  unique (account_id, name)
);

create or replace function private.budget_default_envelopes() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.budget_envelopes(account_id, name, kind, sort_order) values (new.id, 'Salaires', 'salaires', 1), (new.id, 'Moyens', 'moyens', 2);
  return null;
end $$;
create trigger budget_accounts_envelopes after insert on public.budget_accounts for each row execute function private.budget_default_envelopes();

insert into public.budget_accounts(code, name, kind, sort_order) values ('prefecture', 'Préfecture', 'prefecture', 0);

create table public.budget_account_members (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.budget_accounts(id),
  discord_id text not null check (discord_id ~ '^[0-9]{5,25}$'),
  name text not null check (length(trim(name)) between 2 and 120),
  role text not null default 'membre' check (role in ('responsable', 'membre')),
  granted_by_name text,
  created_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by_name text
);
create unique index budget_members_active on public.budget_account_members(account_id, discord_id) where revoked_at is null;

create or replace function private.is_budget_member(p_account uuid, p_role text default null)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.budget_account_members m join public.profiles p on p.discord_id = m.discord_id
    where p.id = auth.uid() and p.status in ('pending', 'approved') and m.account_id = p_account and m.revoked_at is null
      and (p_role is null or m.role = p_role))
$$;
create or replace function private.can_read_budget(p_account uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) or private.is_budget_member(p_account)
$$;

create or replace function public.my_budget_accounts()
returns table (account_id uuid, code text, name text, role text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.code, a.name, m.role from public.budget_account_members m
  join public.budget_accounts a on a.id = m.account_id
  join public.profiles p on p.discord_id = m.discord_id
  where p.id = auth.uid() and p.status in ('pending', 'approved') and m.revoked_at is null and a.active
  order by a.sort_order, a.name
$$;

-- -----------------------------------------------------------------------------
-- Registre des mouvements (immuable)
-- -----------------------------------------------------------------------------
create table public.budget_movements (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.budget_accounts(id),
  envelope_id uuid references public.budget_envelopes(id),
  amount bigint not null check (amount <> 0),
  kind text not null check (kind in ('depot', 'retrait', 'transfert', 'repartition', 'demande', 'contrat', 'impots', 'salaires', 'prevision', 'import', 'correction')),
  label text not null,
  ref text,
  transfer_id uuid,
  request_id uuid,
  forecast_id uuid,
  effective_on date not null default (now() at time zone 'Europe/Paris')::date,
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now()
);
create index budget_movements_account_idx on public.budget_movements(account_id, created_at desc);
create trigger budget_movements_nodelete before delete on public.budget_movements for each row execute function private.forbid_delete();
create trigger budget_movements_noupdate before update on public.budget_movements for each row execute function private.forbid_update();

create or replace function private.budget_balance(p_account uuid, p_envelope uuid default null, p_whole boolean default false)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.budget_movements
  where account_id = p_account and (p_whole or envelope_id is not distinct from p_envelope)
$$;

-- Soldes d'un compte : total, non réparti, et chaque enveloppe.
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
    'total', private.budget_balance(a.id, null, true),
    'unallocated', private.budget_balance(a.id, null, false),
    'envelopes', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'kind', e.kind, 'active', e.active,
        'balance', private.budget_balance(a.id, e.id, false)) order by e.sort_order, e.name)
      from public.budget_envelopes e where e.account_id = a.id), '[]'::jsonb),
    'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions')),
    'members', case when private.has_any_perm(array['budget.manage']) or private.is_budget_member(a.id, 'responsable') then
      coalesce((select jsonb_agg(jsonb_build_object('id', m.id, 'name', m.name, 'discordId', m.discord_id, 'role', m.role, 'since', m.created_at) order by m.role, m.name)
        from public.budget_account_members m where m.account_id = a.id and m.revoked_at is null), '[]'::jsonb) end);
end $$;

-- Vue d'ensemble (espace budget des finances).
create or replace function public.budget_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'code', a.code, 'name', a.name, 'kind', a.kind, 'active', a.active,
      'total', private.budget_balance(a.id, null, true), 'unallocated', private.budget_balance(a.id, null, false),
      'envelopes', coalesce((select jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'kind', e.kind, 'balance', private.budget_balance(a.id, e.id, false))
          order by e.sort_order, e.name) from public.budget_envelopes e where e.account_id = a.id and e.active), '[]'::jsonb),
      'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions')),
      'urgentRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions') and r.urgency = 'urgente'))
    order by a.sort_order, a.name) from public.budget_accounts a), '[]'::jsonb);
end $$;

-- -----------------------------------------------------------------------------
-- Gestion des comptes et des fonds (budget.manage)
-- -----------------------------------------------------------------------------
create or replace function public.budget_account_save(p_id uuid, p_name text, p_role_id text, p_active boolean, p_sort int default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; v_code text;
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if p_role_id is not null and p_role_id <> '' and p_role_id !~ '^[0-9]{5,25}$' then raise exception 'Identifiant de rôle Discord numérique attendu' using errcode = '22023'; end if;
  if v_id is null then
    v_code := left(regexp_replace(lower(translate(trim(p_name), 'àâäéèêëîïôöùûüçÀÂÄÉÈÊËÎÏÔÖÙÛÜÇ''’ ', 'aaaeeeeiioouuucAAAEEEEIIOOUUUC---')), '[^a-z0-9-]+', '-', 'g'), 40);
    insert into public.budget_accounts(code, name, discord_role_id, active, sort_order)
    values (trim(both '-' from v_code), trim(p_name), nullif(p_role_id, ''), coalesce(p_active, true), coalesce(p_sort, 100)) returning id into v_id;
  else
    update public.budget_accounts set name = trim(p_name), discord_role_id = nullif(p_role_id, ''), active = coalesce(p_active, active),
      sort_order = coalesce(p_sort, sort_order) where id = v_id;
    if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('budget_account_save', 'budget_accounts', v_id::text, null, jsonb_build_object('name', p_name, 'role', p_role_id, 'active', p_active), 'budget');
  return v_id;
end $$;

-- p_url : nouvelle URL, '' pour la retirer. Jamais renvoyée au navigateur.
create or replace function public.budget_account_set_webhook(p_id uuid, p_url text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('budget.manage');
  if p_url <> '' and p_url !~ '^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,200}$' then
    raise exception 'URL de webhook Discord invalide' using errcode = '22023';
  end if;
  update public.budget_accounts set webhook_url = nullif(p_url, '') where id = p_id;
  perform private.audit('budget_account_webhook', 'budget_accounts', p_id::text, null, jsonb_build_object('webhook', p_url <> ''), 'budget');
end $$;

create or replace function public.budget_envelope_save(p_id uuid, p_account uuid, p_name text, p_kind text, p_active boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.budget_envelopes(account_id, name, kind) values (p_account, trim(p_name), coalesce(p_kind, 'autre')) returning id into v_id;
  else
    if not coalesce(p_active, true) and private.budget_balance((select account_id from public.budget_envelopes where id = v_id), v_id) <> 0 then
      raise exception 'Videz l''enveloppe (répartissez son solde) avant de la désactiver' using errcode = '22023';
    end if;
    update public.budget_envelopes set name = trim(p_name), kind = coalesce(p_kind, kind), active = coalesce(p_active, true) where id = v_id;
  end if;
  perform private.audit('budget_envelope_save', 'budget_envelopes', v_id::text, null, jsonb_build_object('name', p_name, 'kind', p_kind, 'active', p_active), 'budget');
  return v_id;
end $$;

create or replace function private.budget_check_envelope(p_account uuid, p_envelope uuid)
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.budget_accounts where id = p_account) then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_envelope is not null and not exists (select 1 from public.budget_envelopes where id = p_envelope and account_id = p_account) then
    raise exception 'Enveloppe introuvable pour ce compte' using errcode = 'P0002';
  end if;
end $$;

create or replace function private.budget_name(p_account uuid, p_envelope uuid)
returns text language sql stable security definer set search_path = '' as $$
  select a.name || ' · ' || coalesce((select name from public.budget_envelopes where id = p_envelope), 'non réparti')
  from public.budget_accounts a where a.id = p_account
$$;

-- Écriture de base : contrôle de solde sauf dépassement explicitement accepté.
create or replace function private.budget_write(p_account uuid, p_envelope uuid, p_amount bigint, p_kind text, p_label text,
  p_ref text default null, p_transfer uuid default null, p_request uuid default null, p_forecast uuid default null,
  p_allow_overdraft boolean default false, p_effective date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_bal bigint;
begin
  perform private.budget_check_envelope(p_account, p_envelope);
  if p_amount < 0 and not coalesce(p_allow_overdraft, false) then
    v_bal := private.budget_balance(p_account, p_envelope);
    if v_bal + p_amount < 0 then
      raise exception 'Solde insuffisant sur % : % disponibles, % nécessaires', private.budget_name(p_account, p_envelope), private.euro(v_bal), private.euro(-p_amount)
        using errcode = '22023', hint = 'overdraft';
    end if;
  end if;
  insert into public.budget_movements(account_id, envelope_id, amount, kind, label, ref, transfer_id, request_id, forecast_id, effective_on, created_by, created_by_name)
  values (p_account, p_envelope, p_amount, p_kind, p_label, p_ref, p_transfer, p_request, p_forecast,
    coalesce(p_effective, (now() at time zone 'Europe/Paris')::date), auth.uid(), private.actor_name())
  returning id into v_id;
  return v_id;
end $$;

-- Dépôt (p_amount > 0) ou retrait (p_amount < 0) externe.
create or replace function public.budget_adjust(p_account uuid, p_envelope uuid, p_amount bigint, p_label text, p_allow_overdraft boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; a public.budget_accounts;
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) = 0 then raise exception 'Montant non nul requis' using errcode = '22023'; end if;
  if coalesce(trim(p_label), '') = '' then raise exception 'Libellé obligatoire' using errcode = '22023'; end if;
  v_id := private.budget_write(p_account, p_envelope, p_amount, case when p_amount > 0 then 'depot' else 'retrait' end, trim(p_label),
    null, null, null, null, p_allow_overdraft);
  select * into a from public.budget_accounts where id = p_account;
  perform private.audit('budget_adjust', 'budget_movements', v_id::text, null, jsonb_build_object('account', a.name, 'amount', p_amount), 'budget', p_label);
  perform private.budget_event('budget_mouvement', 'mvt-' || v_id, p_account, '/budget/compte/' || p_account,
    jsonb_build_object('operation', case when p_amount > 0 then 'Ajout de fonds' else 'Retrait de fonds' end, 'montant', private.euro(abs(p_amount)),
      'enveloppe', private.budget_name(p_account, p_envelope), 'libelle', trim(p_label)), null);
  return v_id;
end $$;

-- Transfert entre comptes, ou répartition entre enveloppes d'un même compte.
create or replace function public.budget_transfer(p_from_account uuid, p_from_envelope uuid, p_to_account uuid, p_to_envelope uuid,
  p_amount bigint, p_label text, p_allow_overdraft boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_t uuid := gen_random_uuid(); v_kind text;
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  if p_from_account = p_to_account and p_from_envelope is not distinct from p_to_envelope then raise exception 'Origine et destination identiques' using errcode = '22023'; end if;
  v_kind := case when p_from_account = p_to_account then 'repartition' else 'transfert' end;
  perform private.budget_write(p_from_account, p_from_envelope, -p_amount, v_kind,
    coalesce(nullif(trim(p_label), ''), 'Transfert') || ' → ' || private.budget_name(p_to_account, p_to_envelope), null, v_t, null, null, p_allow_overdraft);
  perform private.budget_write(p_to_account, p_to_envelope, p_amount, v_kind,
    coalesce(nullif(trim(p_label), ''), 'Transfert') || ' ← ' || private.budget_name(p_from_account, p_from_envelope), null, v_t);
  perform private.audit('budget_transfer', 'budget_movements', v_t::text, null,
    jsonb_build_object('from', private.budget_name(p_from_account, p_from_envelope), 'to', private.budget_name(p_to_account, p_to_envelope), 'amount', p_amount), 'budget', p_label);
  if p_from_account <> p_to_account then
    perform private.budget_event('budget_mouvement', 'mvt-' || v_t, p_to_account, '/budget/compte/' || p_to_account,
      jsonb_build_object('operation', 'Fonds reçus', 'montant', private.euro(p_amount), 'enveloppe', private.budget_name(p_to_account, p_to_envelope),
        'libelle', coalesce(nullif(trim(p_label), ''), 'Transfert')), null);
  end if;
  return v_t;
end $$;

-- Membres d'un service (accès à l'espace du service) : finances ou responsable du service.
create or replace function public.budget_member_add(p_account uuid, p_discord text, p_name text, p_role text default 'membre')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not (private.has_perm('budget.manage') or (private.is_budget_member(p_account, 'responsable') and coalesce(p_role, 'membre') = 'membre')) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  if coalesce(p_discord, '') !~ '^[0-9]{5,25}$' then raise exception 'Identifiant Discord numérique attendu' using errcode = '22023'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if exists (select 1 from public.budget_account_members where account_id = p_account and discord_id = p_discord and revoked_at is null) then
    raise exception 'Cette personne a déjà accès à ce compte' using errcode = '23505';
  end if;
  insert into public.budget_account_members(account_id, discord_id, name, role, granted_by_name)
  values (p_account, p_discord, trim(p_name), coalesce(p_role, 'membre'), private.actor_name()) returning id into v_id;
  perform private.audit('budget_member_add', 'budget_account_members', v_id::text, null, jsonb_build_object('account', p_account, 'discord', p_discord, 'role', p_role), 'budget');
  return v_id;
end $$;

create or replace function public.budget_member_remove(p_member uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.budget_account_members;
begin
  select * into m from public.budget_account_members where id = p_member and revoked_at is null for update;
  if m.id is null then raise exception 'Accès introuvable' using errcode = 'P0002'; end if;
  if not (private.has_perm('budget.manage') or (private.is_budget_member(m.account_id, 'responsable') and m.role = 'membre')) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  update public.budget_account_members set revoked_at = now(), revoked_by_name = private.actor_name() where id = p_member;
  perform private.audit('budget_member_remove', 'budget_account_members', p_member::text, to_jsonb(m), null, 'budget');
end $$;

-- -----------------------------------------------------------------------------
-- Contrats (dépense périodique) et prévisions (validation manuelle)
-- -----------------------------------------------------------------------------
create table public.budget_contracts (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  account_id uuid not null references public.budget_accounts(id),
  envelope_id uuid references public.budget_envelopes(id),
  company_id uuid references public.companies(id),
  counterparty text not null check (length(trim(counterparty)) between 2 and 120),
  label text not null check (length(trim(label)) between 2 and 200),
  amount bigint not null check (amount > 0),
  frequency text not null check (frequency in ('hebdomadaire', 'mensuel')),
  starts_on date not null,
  ends_on date,
  status text not null default 'actif' check (status in ('actif', 'termine')),
  created_by_name text,
  created_at timestamptz not null default now(),
  ended_reason text,
  check (ends_on is null or ends_on >= starts_on)
);

create table public.budget_forecasts (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  account_id uuid not null references public.budget_accounts(id),
  envelope_id uuid references public.budget_envelopes(id),
  kind text not null check (kind in ('impots', 'contrat', 'manuel')),
  label text not null,
  amount bigint not null check (amount <> 0),
  due_on date not null,
  status text not null default 'prevue' check (status in ('prevue', 'validee', 'ignoree', 'caduque')),
  company_id uuid references public.companies(id),
  assessment_id uuid references public.tax_assessments(id),
  contract_id uuid references public.budget_contracts(id),
  movement_id uuid references public.budget_movements(id),
  decided_by_name text,
  decided_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);
create index budget_forecasts_due_idx on public.budget_forecasts(status, due_on);

create or replace function public.budget_contract_save(p_account uuid, p_envelope uuid, p_company uuid, p_counterparty text, p_label text,
  p_amount bigint, p_frequency text, p_starts date, p_ends date default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_cp text := p_counterparty;
begin
  perform private.require_perm('budget.manage');
  perform private.budget_check_envelope(p_account, p_envelope);
  if p_company is not null then select name into v_cp from public.companies where id = p_company; end if;
  if coalesce(trim(v_cp), '') = '' then raise exception 'Cocontractant obligatoire' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  insert into public.budget_contracts(ref, account_id, envelope_id, company_id, counterparty, label, amount, frequency, starts_on, ends_on, created_by_name)
  values (private.new_ref('CB'), p_account, p_envelope, p_company, trim(v_cp), trim(p_label), p_amount, p_frequency, p_starts, p_ends, private.actor_name())
  returning id into v_id;
  perform private.audit('budget_contract_create', 'budget_contracts', v_id::text, null,
    jsonb_build_object('label', p_label, 'amount', p_amount, 'frequency', p_frequency), 'budget');
  perform private.budget_forecast_refresh();
  return v_id;
end $$;

create or replace function public.budget_contract_end(p_contract uuid, p_reason text, p_end date default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_end date := coalesce(p_end, (now() at time zone 'Europe/Paris')::date);
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.budget_contracts set status = 'termine', ends_on = least(coalesce(ends_on, v_end), v_end), ended_reason = trim(p_reason) where id = p_contract and status = 'actif';
  if not found then raise exception 'Contrat introuvable ou déjà terminé' using errcode = 'P0002'; end if;
  update public.budget_forecasts set status = 'caduque', note = 'Contrat terminé : ' || trim(p_reason)
  where contract_id = p_contract and status = 'prevue' and due_on > v_end;
  perform private.audit('budget_contract_end', 'budget_contracts', p_contract::text, null, jsonb_build_object('fin', v_end), 'budget', p_reason);
end $$;

-- Génère les prévisions manquantes (idempotent) : impôts émis à encaisser et
-- échéances des contrats sur 8 semaines. Ne crée AUCUN mouvement.
create or replace function private.budget_forecast_refresh()
returns int language plpgsql security definer set search_path = '' as $$
declare v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture');
  v_today date := (now() at time zone 'Europe/Paris')::date; n int := 0; k int; c record; d date; i int;
begin
  if v_pref is null then return 0; end if;
  -- Impôts : un bulletin d'imposition émis = une recette prévue au compte Préfecture.
  insert into public.budget_forecasts(source_key, account_id, kind, label, amount, due_on, company_id, assessment_id)
  select 'assess:' || t.id, v_pref, 'impots', 'Impôts ' || co.name || ' · ' || d2.period, t.amount,
    coalesce(t.paid_at, t.due_at, t.issued_at)::date, t.company_id, t.id
  from public.tax_assessments t join public.companies co on co.id = t.company_id
  join public.tax_declarations d2 on d2.id = t.declaration_id
  where t.status in ('a_payer', 'payee') and t.amount > 0 and t.issued_at > now() - interval '60 days'
  on conflict (source_key) do nothing;
  get diagnostics k = row_count; n := n + k;
  update public.budget_forecasts f set status = 'caduque', note = 'Bulletin d''imposition annulé ou remplacé'
  from public.tax_assessments t where f.assessment_id = t.id and f.status = 'prevue' and t.status in ('annulee', 'remplacee');
  -- Contrats : échéances jusqu'à 8 semaines.
  for c in select * from public.budget_contracts where status = 'actif' loop
    i := 0;
    loop
      d := case when c.frequency = 'hebdomadaire' then c.starts_on + 7 * i else (c.starts_on + make_interval(months => i))::date end;
      exit when d > v_today + 56 or (c.ends_on is not null and d > c.ends_on) or i > 400;
      if d >= v_today - 14 then
        insert into public.budget_forecasts(source_key, account_id, envelope_id, kind, label, amount, due_on, contract_id, company_id)
        values ('contract:' || c.id || ':' || d, c.account_id, c.envelope_id, 'contrat', c.label || ' — ' || c.counterparty || ' (' || c.ref || ')',
          -c.amount, d, c.id, c.company_id)
        on conflict (source_key) do nothing;
        get diagnostics k = row_count; n := n + k;
      end if;
      i := i + 1;
    end loop;
  end loop;
  return n;
end $$;

-- Prévisions arrivées à échéance : une notification par prévision (sans rien débiter).
create or replace function private.budget_forecast_notify_due()
returns int language plpgsql security definer set search_path = '' as $$
declare f record; n int := 0;
begin
  for f in select * from public.budget_forecasts where status = 'prevue' and due_on <= (now() at time zone 'Europe/Paris')::date loop
    perform private.notify_perm('budget.manage', 'budget', 'Prévision à valider : ' || f.label, private.euro(f.amount), '/budget?onglet=previsions',
      'normal', 'budget_forecasts', f.id::text, 'forecast-due-' || f.id);
    perform private.budget_event('budget_prevision', 'forecast-due-' || f.id, null, '/budget?onglet=previsions',
      jsonb_build_object('libelle', f.label, 'montant', private.euro(f.amount), 'date', to_char(f.due_on, 'DD/MM/YYYY')), null);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.budget_forecasts_refresh()
returns int language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return private.budget_forecast_refresh();
end $$;

create or replace function public.budget_forecast_add(p_account uuid, p_envelope uuid, p_label text, p_amount bigint, p_due date)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('budget.manage');
  perform private.budget_check_envelope(p_account, p_envelope);
  if coalesce(p_amount, 0) = 0 or coalesce(trim(p_label), '') = '' or p_due is null then raise exception 'Libellé, montant non nul et date requis' using errcode = '22023'; end if;
  insert into public.budget_forecasts(source_key, account_id, envelope_id, kind, label, amount, due_on)
  values ('manual:' || gen_random_uuid(), p_account, p_envelope, 'manuel', trim(p_label), p_amount, p_due) returning id into v_id;
  return v_id;
end $$;

-- Validation (seule façon d'appliquer une prévision) : écriture au registre.
create or replace function public.budget_forecast_validate(p_forecast uuid, p_amount bigint default null, p_note text default null, p_allow_overdraft boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare f public.budget_forecasts; v_mvt uuid; v_amount bigint;
begin
  perform private.require_perm('budget.manage');
  select * into f from public.budget_forecasts where id = p_forecast for update;
  if f.id is null or f.status <> 'prevue' then raise exception 'Prévision introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  v_amount := coalesce(p_amount, f.amount);
  if v_amount = 0 or sign(v_amount) <> sign(f.amount) then raise exception 'Montant invalide' using errcode = '22023'; end if;
  v_mvt := private.budget_write(f.account_id, f.envelope_id, v_amount, case f.kind when 'impots' then 'impots' when 'contrat' then 'contrat' else 'prevision' end,
    f.label || coalesce(' — ' || nullif(trim(p_note), ''), ''), null, null, null, f.id, p_allow_overdraft);
  update public.budget_forecasts set status = 'validee', movement_id = v_mvt, decided_by_name = private.actor_name(), decided_at = now(),
    note = nullif(trim(coalesce(p_note, '')), ''), amount = v_amount where id = f.id;
  perform private.audit('budget_forecast_validate', 'budget_forecasts', f.id::text, to_jsonb(f), jsonb_build_object('amount', v_amount), 'budget', p_note);
  return v_mvt;
end $$;

create or replace function public.budget_forecast_ignore(p_forecast uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.budget_forecasts set status = 'ignoree', decided_by_name = private.actor_name(), decided_at = now(), note = trim(p_reason)
  where id = p_forecast and status = 'prevue';
  if not found then raise exception 'Prévision introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  perform private.audit('budget_forecast_ignore', 'budget_forecasts', p_forecast::text, null, null, 'budget', p_reason);
end $$;

-- -----------------------------------------------------------------------------
-- Demandes de moyens
-- -----------------------------------------------------------------------------
create table public.budget_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  account_id uuid not null references public.budget_accounts(id),
  requester_id uuid references public.profiles(id),
  requester_name text not null,
  object text not null,
  nature text not null check (nature in ('equipement', 'vehicule', 'salaires', 'autre')),
  urgency text not null default 'normale' check (urgency in ('normale', 'prioritaire', 'urgente')),
  justification text,
  lines jsonb not null,
  amount bigint not null check (amount >= 0),
  period text not null check (period ~ '^[0-9]{4}-[0-9]{2}$'),
  status text not null default 'recue' check (status in ('recue', 'precisions', 'accordee', 'partielle', 'refusee', 'annulee')),
  decision_lines jsonb,
  amount_granted bigint,
  decision_comment text,
  envelope_id uuid references public.budget_envelopes(id),
  decided_by uuid references public.profiles(id),
  decided_by_name text,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index budget_requests_status_idx on public.budget_requests(status, urgency, created_at);
create trigger budget_requests_touch before update on public.budget_requests for each row execute function private.touch_updated_at();
create trigger budget_requests_nodelete before delete on public.budget_requests for each row execute function private.forbid_delete();

create table public.budget_request_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.budget_requests(id),
  author_id uuid references public.profiles(id),
  author_name text not null,
  from_finance boolean not null,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create trigger budget_request_messages_nodelete before delete on public.budget_request_messages for each row execute function private.forbid_delete();

create or replace function private.budget_lines(p_lines jsonb)
returns jsonb language plpgsql immutable as $$
declare l jsonb; v_out jsonb := '[]'::jsonb;
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then raise exception 'Au moins un article est requis' using errcode = '22023'; end if;
  if jsonb_array_length(p_lines) > 50 then raise exception '50 articles au maximum' using errcode = '22023'; end if;
  for l in select * from jsonb_array_elements(p_lines) loop
    if coalesce(trim(l ->> 'designation'), '') = '' then raise exception 'Chaque article doit avoir une désignation' using errcode = '22023'; end if;
    if coalesce(l ->> 'quantite', '') !~ '^[0-9]+$' or (l ->> 'quantite')::bigint <= 0 then raise exception 'Quantité entière positive requise (%)', l ->> 'designation' using errcode = '22023'; end if;
    if coalesce(l ->> 'prixUnitaire', '') !~ '^[0-9]+$' then raise exception 'Prix unitaire entier positif requis (%)', l ->> 'designation' using errcode = '22023'; end if;
    v_out := v_out || jsonb_build_object('designation', left(trim(l ->> 'designation'), 120), 'quantite', (l ->> 'quantite')::bigint, 'prixUnitaire', (l ->> 'prixUnitaire')::bigint);
  end loop;
  return v_out;
end $$;

create or replace function private.budget_lines_total(p_lines jsonb)
returns bigint language sql immutable as $$
  select coalesce(sum((x ->> 'quantite')::bigint * (x ->> 'prixUnitaire')::bigint), 0)::bigint from jsonb_array_elements(p_lines) x
$$;

create or replace function private.budget_object(p_lines jsonb)
returns text language sql immutable as $$
  select (p_lines -> 0 ->> 'designation') || case when jsonb_array_length(p_lines) > 1
    then ' et ' || (jsonb_array_length(p_lines) - 1) || ' autre' || case when jsonb_array_length(p_lines) > 2 then 's' else '' end || ' article'
      || case when jsonb_array_length(p_lines) > 2 then 's' else '' end else '' end
$$;

create or replace function public.budget_request_create(p_account uuid, p_nature text, p_urgency text, p_justification text, p_lines jsonb, p_object text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_lines jsonb; a public.budget_accounts; v_ref text := private.new_ref('DM'); v_amount bigint;
begin
  if not (private.is_budget_member(p_account) or private.has_any_perm(array['budget.manage', 'budget.decide'])) then
    raise exception 'Seuls les membres du service peuvent faire une demande' using errcode = '42501';
  end if;
  select * into a from public.budget_accounts where id = p_account and active;
  if a.id is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_urgency not in ('normale', 'prioritaire', 'urgente') then raise exception 'Priorité invalide' using errcode = '22023'; end if;
  v_lines := private.budget_lines(p_lines);
  v_amount := private.budget_lines_total(v_lines);
  insert into public.budget_requests(ref, account_id, requester_id, requester_name, object, nature, urgency, justification, lines, amount, period)
  values (v_ref, p_account, auth.uid(), coalesce(private.actor_name(), 'Service'), coalesce(nullif(trim(p_object), ''), private.budget_object(v_lines)),
    p_nature, p_urgency, nullif(trim(coalesce(p_justification, '')), ''), v_lines, v_amount, to_char(now() at time zone 'Europe/Paris', 'YYYY-MM'))
  returning id into v_id;
  perform private.audit('budget_request_create', 'budget_requests', v_id::text, null, jsonb_build_object('ref', v_ref, 'amount', v_amount, 'urgency', p_urgency), 'budget');
  perform private.notify_perm('budget.decide', 'budget', 'Nouvelle demande ' || case p_urgency when 'urgente' then 'URGENTE ' when 'prioritaire' then 'prioritaire ' else '' end
    || 'de ' || a.name || ' : ' || private.euro(v_amount), null, '/budget/demande/' || v_id,
    case p_urgency when 'urgente' then 'urgent' when 'prioritaire' then 'high' else 'normal' end, 'budget_requests', v_id::text, 'dm-new-' || v_id);
  perform private.budget_document('demande', p_account, v_id, null);
  return v_id;
end $$;

-- Précisions demandées par les finances.
create or replace function public.budget_request_ask(p_request uuid, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests;
begin
  perform private.require_perm('budget.decide');
  if coalesce(trim(p_message), '') = '' then raise exception 'Message obligatoire' using errcode = '22023'; end if;
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null or r.status not in ('recue', 'precisions') then raise exception 'Demande introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  insert into public.budget_request_messages(request_id, author_id, author_name, from_finance, body) values (r.id, auth.uid(), private.actor_name(), true, trim(p_message));
  update public.budget_requests set status = 'precisions' where id = r.id;
  perform private.budget_notify_members(r.account_id, 'Précisions demandées sur ' || r.ref, '/budget/demande/' || r.id, 'dm-ask-' || r.id || '-' || extract(epoch from now())::bigint);
  perform private.budget_event('budget_precisions', 'dm-ask-' || r.id || '-' || extract(epoch from clock_timestamp())::bigint, r.account_id, '/budget/demande/' || r.id,
    jsonb_build_object('ref', r.ref, 'objet', r.object, 'message', left(trim(p_message), 500)), null);
end $$;

-- Réponse du service (message, articles corrigés facultatifs).
create or replace function public.budget_request_reply(p_request uuid, p_message text, p_lines jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_lines jsonb;
begin
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if not (private.is_budget_member(r.account_id) or private.has_any_perm(array['budget.decide', 'budget.manage'])) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if coalesce(trim(p_message), '') = '' then raise exception 'Message obligatoire' using errcode = '22023'; end if;
  if r.status not in ('recue', 'precisions') then raise exception 'Cette demande est déjà traitée' using errcode = '22023'; end if;
  insert into public.budget_request_messages(request_id, author_id, author_name, from_finance, body)
  values (r.id, auth.uid(), private.actor_name(), private.has_any_perm(array['budget.decide', 'budget.manage']) and not private.is_budget_member(r.account_id), trim(p_message));
  if p_lines is not null then
    v_lines := private.budget_lines(p_lines);
    update public.budget_requests set lines = v_lines, amount = private.budget_lines_total(v_lines), object = private.budget_object(v_lines) where id = r.id;
  end if;
  if private.is_budget_member(r.account_id) then
    update public.budget_requests set status = 'recue' where id = r.id;
    perform private.notify_perm('budget.decide', 'budget', 'Réponse du service sur ' || r.ref, left(trim(p_message), 200), '/budget/demande/' || r.id,
      'normal', 'budget_requests', r.id::text, 'dm-reply-' || r.id || '-' || extract(epoch from clock_timestamp())::bigint);
    perform private.budget_event('budget_reponse', 'dm-reply-' || r.id || '-' || extract(epoch from clock_timestamp())::bigint, null, '/budget/demande/' || r.id,
      jsonb_build_object('ref', r.ref, 'service', (select name from public.budget_accounts where id = r.account_id), 'message', left(trim(p_message), 500)), null);
  end if;
end $$;

create or replace function public.budget_request_cancel(p_request uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests;
begin
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null or r.status not in ('recue', 'precisions') then raise exception 'Demande introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  if not (private.is_budget_member(r.account_id) or private.has_perm('budget.decide')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  update public.budget_requests set status = 'annulee', decision_comment = nullif(trim(coalesce(p_reason, '')), ''), decided_by_name = private.actor_name(), decided_at = now() where id = r.id;
  perform private.audit('budget_request_cancel', 'budget_requests', r.id::text, null, null, 'budget', p_reason);
end $$;

-- Décision : p_lines = [{ quantite, prixUnitaire, motif }] dans l'ordre des articles demandés.
create or replace function public.budget_request_decide(p_request uuid, p_lines jsonb, p_comment text default null,
  p_envelope uuid default null, p_allow_overdraft boolean default false)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_dec jsonb := '[]'::jsonb; i int; asked jsonb; got jsonb; v_q bigint; v_p bigint; v_total bigint := 0;
  v_status text; v_env uuid; v_full boolean := true;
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
  v_env := coalesce(p_envelope, (select id from public.budget_envelopes where account_id = r.account_id and active
    and kind = case when r.nature = 'salaires' then 'salaires' else 'moyens' end order by sort_order limit 1));
  if v_total > 0 then
    perform private.budget_write(r.account_id, v_env, -v_total, 'demande', 'Demande ' || r.ref || ' — ' || r.object, r.ref, null, r.id, null, p_allow_overdraft);
  end if;
  update public.budget_requests set status = v_status, decision_lines = v_dec, amount_granted = v_total, decision_comment = nullif(trim(coalesce(p_comment, '')), ''),
    envelope_id = case when v_total > 0 then v_env end, decided_by = auth.uid(), decided_by_name = private.actor_name(), decided_at = now()
  where id = r.id;
  perform private.audit('budget_request_decide', 'budget_requests', r.id::text, null, jsonb_build_object('status', v_status, 'granted', v_total), 'budget', p_comment);
  perform private.budget_notify_members(r.account_id, 'Décision sur ' || r.ref || ' : ' || case v_status when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' else 'refusée' end,
    '/budget/demande/' || r.id, 'dm-decide-' || r.id);
  perform private.budget_document('decision', r.account_id, r.id, null);
  return v_status;
end $$;

-- -----------------------------------------------------------------------------
-- Bulletins (images) et notifications
-- -----------------------------------------------------------------------------
create table public.budget_documents (
  id uuid primary key default gen_random_uuid(),
  ref text not null,
  kind text not null check (kind in ('demande', 'decision', 'etat_paye')),
  account_id uuid references public.budget_accounts(id),
  request_id uuid references public.budget_requests(id),
  period text,
  data jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'generated', 'failed')),
  attempts int not null default 0,
  path text,
  error text,
  created_at timestamptz not null default now(),
  generated_at timestamptz
);
create index budget_documents_pending_idx on public.budget_documents(status, created_at);

create or replace function private.euro(p bigint)
returns text language sql immutable as $$
  select case when p < 0 then '-' else '' end || replace(to_char(abs(p), 'FM999G999G999G999'), ',', ' ') || ' €'
$$;

create or replace function private.budget_notify_members(p_account uuid, p_title text, p_link text, p_dedupe text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  for v in select p.id from public.budget_account_members m join public.profiles p on p.discord_id = m.discord_id
           where m.account_id = p_account and m.revoked_at is null and p.status in ('pending', 'approved') loop
    perform private.notify(v, 'budget', p_title, null, p_link, 'high', 'budget_accounts', p_account::text, p_dedupe || '-' || v);
  end loop;
end $$;

-- Événement Discord lié au budget : mention du rôle du service, webhook du
-- service s'il est défini, image jointe (bulletin) facultative.
alter table public.discord_outbox add column mention_role_id text, add column budget_account_id uuid references public.budget_accounts(id);
create or replace function private.budget_event(p_code text, p_key text, p_account uuid, p_link text, p_vars jsonb, p_attachment jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; a public.budget_accounts;
begin
  select * into e from public.notification_events where code = p_code;
  if e.code is null or not e.enabled then return; end if;
  if p_account is not null then select * into a from public.budget_accounts where id = p_account; end if;
  insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload, mention_role_id, budget_account_id)
  values (p_code, p_key, case when a.id is not null then 'role' else 'channel' end, e.label, p_link,
    coalesce(p_vars, '{}'::jsonb) || jsonb_build_object('service', coalesce(a.name, p_vars ->> 'service', 'Préfecture'))
      || case when p_attachment is not null then jsonb_build_object('attachment', p_attachment) else '{}'::jsonb end,
    a.discord_role_id, a.id)
  on conflict (idempotency_key) do nothing;
end $$;

-- Instantané du bulletin à produire.
create or replace function private.budget_document(p_kind text, p_account uuid, p_request uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; a public.budget_accounts; v_id uuid; v_data jsonb := p_data; v_ref text;
begin
  if p_request is not null then
    select * into r from public.budget_requests where id = p_request;
    select * into a from public.budget_accounts where id = r.account_id;
    v_ref := r.ref;
    v_data := jsonb_build_object('ref', r.ref, 'service', a.name, 'requester', r.requester_name, 'object', r.object, 'nature', r.nature,
      'urgency', r.urgency, 'justification', r.justification, 'lines', r.lines, 'amount', r.amount, 'period', r.period,
      'receivedAt', r.created_at, 'status', r.status, 'decisionLines', r.decision_lines, 'amountGranted', r.amount_granted,
      'comment', r.decision_comment, 'decidedAt', r.decided_at, 'decidedBy', r.decided_by_name,
      'envelope', (select name from public.budget_envelopes where id = r.envelope_id));
  else
    v_ref := v_data ->> 'ref';
  end if;
  insert into public.budget_documents(ref, kind, account_id, request_id, period, data)
  values (v_ref, p_kind, coalesce(p_account, r.account_id), p_request, v_data ->> 'period', v_data) returning id into v_id;
  return v_id;
end $$;

-- Pour l'Edge Function budget-docs (service_role).
create or replace function public.budget_documents_pending(p_limit int default 5)
returns setof public.budget_documents language plpgsql security definer set search_path = '' as $$
begin
  return query update public.budget_documents d set attempts = d.attempts + 1
  where d.id in (select id from public.budget_documents where status = 'pending' or (status = 'failed' and attempts < 5)
                 order by created_at limit p_limit for update skip locked)
  returning d.*;
end $$;

create or replace function public.budget_document_result(p_id uuid, p_path text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.budget_documents; v_code text; v_vars jsonb;
begin
  select * into d from public.budget_documents where id = p_id;
  if d.id is null then return; end if;
  if p_error is not null then
    update public.budget_documents set status = 'failed', error = left(p_error, 500) where id = p_id;
    return;
  end if;
  update public.budget_documents set status = 'generated', path = p_path, error = null, generated_at = now() where id = p_id;
  v_code := case d.kind when 'demande' then 'budget_demande' when 'decision' then 'budget_decision' else 'budget_etat_paye' end;
  v_vars := jsonb_build_object('ref', d.ref, 'objet', d.data ->> 'object', 'montant', private.euro(coalesce((d.data ->> 'amount')::bigint, (d.data ->> 'total')::bigint, 0)),
    'accorde', private.euro(coalesce((d.data ->> 'amountGranted')::bigint, 0)),
    'urgence', case d.data ->> 'urgency' when 'urgente' then 'URGENTE' when 'prioritaire' then 'prioritaire' else 'normale' end,
    'decision', case d.data ->> 'status' when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' when 'refusee' then 'refusée' else '' end,
    'semaine', d.data ->> 'period', 'agents', d.data ->> 'agentsCount');
  perform private.budget_event(v_code, 'doc-' || d.id,
    case when d.kind = 'decision' then d.account_id when d.kind = 'etat_paye' then d.account_id else null end,
    case when d.request_id is not null then '/budget/demande/' || d.request_id else '/budget/compte/' || d.account_id end,
    v_vars, jsonb_build_object('bucket', 'budget-docs', 'path', p_path, 'name', d.ref || '.png'));
end $$;

-- Événements configurables (Administration → Notifications Discord).
insert into public.notification_events(code, category, label, description, variables, default_template, enabled, mention_mode, sort_order) values
 ('budget_demande', 'Budget', 'Nouvelle demande de moyens', 'Pour les finances, avec le bulletin de la demande en image.', '{service,ref,objet,montant,urgence,lien}',
  '{mention} Nouvelle demande **{ref}** de **{service}** ({urgence}) : {objet} — {montant}.\n{lien}', true, 'aucune', 90),
 ('budget_decision', 'Budget', 'Décision budgétaire', 'Au service concerné (mention de son rôle), avec le bulletin de décision.', '{service,ref,objet,decision,accorde,lien}',
  '{mention} Demande **{ref}** ({objet}) : **{decision}** — {accorde} accordés.\n{lien}', true, 'destinataire', 91),
 ('budget_precisions', 'Budget', 'Précisions demandées', 'Au service concerné : les finances posent une question.', '{service,ref,objet,message,lien}',
  '{mention} Précisions demandées sur **{ref}** ({objet}) : {message}\n{lien}', true, 'destinataire', 92),
 ('budget_reponse', 'Budget', 'Réponse d''un service', 'Pour les finances : le service a répondu.', '{service,ref,message,lien}',
  '{mention} **{service}** a répondu sur **{ref}** : {message}\n{lien}', true, 'aucune', 93),
 ('budget_mouvement', 'Budget', 'Mouvement de fonds', 'Au service concerné : fonds ajoutés, retirés ou reçus.', '{service,operation,montant,enveloppe,libelle,lien}',
  '{mention} **{service}** — {operation} : {montant} ({enveloppe}) · {libelle}\n{lien}', true, 'destinataire', 94),
 ('budget_prevision', 'Budget', 'Prévision à valider', 'Pour les finances : une prévision arrive à échéance (rien n''est débité sans validation).', '{libelle,montant,date,lien}',
  '{mention} Prévision à valider : {libelle} — {montant} (échéance {date}).\n{lien}', true, 'aucune', 95),
 ('budget_etat_paye', 'Budget', 'État de paye', 'Quand les salaires de la Préfecture sont versés, avec l''état de paye en image.', '{semaine,montant,agents,lien}',
  '{mention} Salaires versés — {semaine} : {montant} pour {agents} agent(s).\n{lien}', true, 'aucune', 96)
on conflict (code) do nothing;

-- Réservation Discord : mention du rôle du service et webhook propre au service.
drop function public.discord_outbox_claim(int);
create or replace function public.discord_outbox_claim(p_limit int default 20)
returns table (id uuid, event_type text, company_id uuid, message text, link text, attempts int, recipient_discord_id text, company_name text,
  payload jsonb, template text, webhook_url text, mention_mode text, role_id text, mention_role_id text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select o.id from public.discord_outbox o
    where (o.status in ('pending', 'failed') and o.next_attempt_at <= now()) or (o.status = 'sending' and o.locked_at < now() - interval '5 minutes')
    order by o.created_at limit p_limit for update skip locked
  ), upd as (
    update public.discord_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1,
      recipient_discord_id = coalesce(o.mention_discord_id,
        (select l.discord_id from public.company_leaders l where l.company_id = o.company_id and l.ended_at is null))
    from due where o.id = due.id returning o.*
  )
  select u.id, u.event_type, u.company_id, u.message, u.link, u.attempts, u.recipient_discord_id, c.name, u.payload,
    coalesce(e.message_template, e.default_template, '{mention} {message}\n{lien}'),
    coalesce((select ba.webhook_url from public.budget_accounts ba where ba.id = u.budget_account_id), e.webhook_url),
    coalesce(e.mention_mode, 'destinataire'), e.role_id, u.mention_role_id
  from upd u left join public.companies c on c.id = u.company_id left join public.notification_events e on e.code = u.event_type;
end $$;
revoke all on function public.discord_outbox_claim(int) from public, anon, authenticated;
grant execute on function public.discord_outbox_claim(int) to service_role;

-- -----------------------------------------------------------------------------
-- Salaires versés (Préfecture) : débit de l'enveloppe Salaires et état de paye.
-- -----------------------------------------------------------------------------
create or replace function public.pay_mark_paid(p_ids uuid[])
returns int language plpgsql security definer set search_path = '' as $$
declare n int; v_ids uuid[]; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture'); v_env uuid; per record; v_lines jsonb; v_before bigint;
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
    v_before := private.budget_balance(v_pref, v_env);
    perform private.budget_write(v_pref, v_env, -per.total, 'salaires', 'Salaires versés — ' || per.period, 'PY-' || replace(per.period, '-', ''),
      null, null, null, true);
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

-- -----------------------------------------------------------------------------
-- Accès des services publics : demande d'accès « service public »
-- -----------------------------------------------------------------------------
alter table public.profiles drop constraint if exists profiles_access_kind_check;
alter table public.profiles add constraint profiles_access_kind_check check (access_kind in ('prefecture', 'entreprise', 'service'));

create or replace function public.request_access(p_first_name text, p_last_name text, p_kind text, p_company text default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.profiles; v_first boolean; v_name text;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if p.id is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then raise exception 'Votre demande a déjà été traitée' using errcode = '22023'; end if;
  if coalesce(trim(p_first_name), '') = '' or coalesce(trim(p_last_name), '') = '' then raise exception 'Nom et prénom obligatoires' using errcode = '22023'; end if;
  if p_kind not in ('prefecture', 'entreprise', 'service') then raise exception 'Type d''accès invalide' using errcode = '22023'; end if;
  if p_kind in ('entreprise', 'service') and coalesce(trim(p_company), '') = '' then
    raise exception '%', case when p_kind = 'service' then 'Nom du service obligatoire' else 'Nom de l''entreprise obligatoire' end using errcode = '22023';
  end if;
  v_first := p.requested_at is null;
  v_name := initcap(trim(p_first_name)) || ' ' || upper(trim(p_last_name));
  update public.profiles set first_name = trim(p_first_name), last_name = trim(p_last_name), rp_name = v_name, access_kind = p_kind,
    company_name = case when p_kind in ('entreprise', 'service') then trim(p_company) end, request_note = nullif(trim(coalesce(p_note, '')), ''),
    requested_at = coalesce(requested_at, now())
  where id = p.id;
  insert into public.access_events(user_id, action, details, actor_id)
  values (p.id, 'assignment_changed', jsonb_build_object('demande', jsonb_build_object('prenom', trim(p_first_name), 'nom', trim(p_last_name), 'type', p_kind, 'nom_structure', p_company)), p.id);
  if v_first then
    if p_kind = 'prefecture' then
      perform private.notify_perm('admin.users', 'compte', 'Demande d''accès Préfecture : ' || v_name, null, '/admin/comptes/' || p.id, 'high', 'profiles', p.id::text, 'request-' || p.id);
    elsif p_kind = 'entreprise' then
      perform private.notify_perm('companies.manage', 'entreprises', 'Demande d''accès dirigeant : ' || trim(p_company) || ' (' || v_name || ')', null,
        '/entreprises?demandes=1', 'high', 'profiles', p.id::text, 'request-' || p.id);
    else
      perform private.notify_perm('budget.manage', 'budget', 'Demande d''accès service public : ' || trim(p_company) || ' (' || v_name || ')', null,
        '/budget?onglet=acces', 'high', 'profiles', p.id::text, 'request-' || p.id);
    end if;
  end if;
end $$;

create or replace function public.budget_access_requests()
returns table (profile_id uuid, discord_id text, discord_username text, first_name text, last_name text, service_name text, request_note text, requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.discord_id, p.discord_username, p.first_name, p.last_name, p.company_name, p.request_note, p.requested_at
  from public.profiles p
  where private.has_perm('budget.manage') and p.status = 'pending' and p.access_kind = 'service' and p.discord_id is not null
    and not exists (select 1 from public.budget_account_members m where m.discord_id = p.discord_id and m.revoked_at is null)
  order by p.requested_at
$$;

-- Tâche planifiée existante (toutes les 15 min) : prévisions à jour et rappels.
create or replace function public.budget_tick()
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  return jsonb_build_object('created', private.budget_forecast_refresh(), 'due', private.budget_forecast_notify_due());
end $$;
revoke all on function public.budget_tick() from public, anon, authenticated;
grant execute on function public.budget_tick() to service_role;

-- -----------------------------------------------------------------------------
-- Stockage des bulletins : budget-docs/<compte>/<ref>.png
-- -----------------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('budget-docs', 'budget-docs', false, 5242880, array['image/png'])
on conflict (id) do update set public = false;
create policy budget_docs_read on storage.objects for select to authenticated
  using (bucket_id = 'budget-docs' and private.can_read_budget(private.safe_uuid((storage.foldername(name))[1])));

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.budget_accounts enable row level security;
alter table public.budget_envelopes enable row level security;
alter table public.budget_account_members enable row level security;
alter table public.budget_movements enable row level security;
alter table public.budget_contracts enable row level security;
alter table public.budget_forecasts enable row level security;
alter table public.budget_requests enable row level security;
alter table public.budget_request_messages enable row level security;
alter table public.budget_documents enable row level security;
revoke all on public.budget_accounts, public.budget_envelopes, public.budget_account_members, public.budget_movements, public.budget_contracts,
  public.budget_forecasts, public.budget_requests, public.budget_request_messages, public.budget_documents from anon, authenticated;
grant select (id, code, name, kind, active, discord_role_id, sort_order, created_at) on public.budget_accounts to authenticated;
grant select on public.budget_envelopes, public.budget_movements, public.budget_contracts, public.budget_forecasts, public.budget_requests,
  public.budget_request_messages, public.budget_documents to authenticated;
grant select (id, account_id, name, role, created_at, revoked_at) on public.budget_account_members to authenticated;

create policy ba_read on public.budget_accounts for select to authenticated using (private.can_read_budget(id));
create policy be_read on public.budget_envelopes for select to authenticated using (private.can_read_budget(account_id));
create policy bm_read on public.budget_movements for select to authenticated using (private.can_read_budget(account_id));
create policy bmem_read on public.budget_account_members for select to authenticated using (private.can_read_budget(account_id));
create policy bc_read on public.budget_contracts for select to authenticated using (private.has_any_perm(array['budget.read', 'budget.manage']));
create policy bf_read on public.budget_forecasts for select to authenticated using (private.has_any_perm(array['budget.read', 'budget.manage']));
create policy br_read on public.budget_requests for select to authenticated using (private.can_read_budget(account_id));
create policy brm_read on public.budget_request_messages for select to authenticated
  using (exists (select 1 from public.budget_requests r where r.id = request_id and private.can_read_budget(r.account_id)));
create policy bd_read on public.budget_documents for select to authenticated using (private.can_read_budget(account_id));

grant execute on function public.my_budget_accounts(), public.budget_account_summary(uuid), public.budget_overview(),
  public.budget_account_save(uuid, text, text, boolean, int), public.budget_account_set_webhook(uuid, text),
  public.budget_envelope_save(uuid, uuid, text, text, boolean), public.budget_adjust(uuid, uuid, bigint, text, boolean),
  public.budget_transfer(uuid, uuid, uuid, uuid, bigint, text, boolean), public.budget_member_add(uuid, text, text, text), public.budget_member_remove(uuid),
  public.budget_contract_save(uuid, uuid, uuid, text, text, bigint, text, date, date), public.budget_contract_end(uuid, text, date),
  public.budget_forecasts_refresh(), public.budget_forecast_add(uuid, uuid, text, bigint, date),
  public.budget_forecast_validate(uuid, bigint, text, boolean), public.budget_forecast_ignore(uuid, text),
  public.budget_request_create(uuid, text, text, text, jsonb, text), public.budget_request_ask(uuid, text),
  public.budget_request_reply(uuid, text, jsonb), public.budget_request_cancel(uuid, text),
  public.budget_request_decide(uuid, jsonb, text, uuid, boolean), public.budget_access_requests(),
  public.request_access(text, text, text, text, text) to authenticated;
revoke all on function public.budget_documents_pending(int), public.budget_document_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.budget_documents_pending(int), public.budget_document_result(uuid, text, text) to service_role;

alter publication supabase_realtime add table public.budget_requests;
