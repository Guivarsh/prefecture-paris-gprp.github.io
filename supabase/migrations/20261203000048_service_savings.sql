-- Économies des services publics : une enveloppe « Économies » par service, alimentée par un bouton
-- « Ajouter aux économies » (nouveau budget ou budget non dépensé d'une enveloppe), avec un plafond
-- réglable de ce que le service peut économiser par mois. Les économies peuvent ensuite être utilisées
-- (reversées sur l'enveloppe Salaires ou Moyens).

alter table public.budget_envelopes drop constraint if exists budget_envelopes_kind_check;
alter table public.budget_envelopes add constraint budget_envelopes_kind_check check (kind in ('salaires', 'moyens', 'autre', 'economies'));
alter table public.budget_envelopes add column if not exists monthly_cap bigint check (monthly_cap is null or monthly_cap >= 0);

alter table public.budget_envelope_movements drop constraint if exists budget_envelope_movements_kind_check;
alter table public.budget_envelope_movements add constraint budget_envelope_movements_kind_check
  check (kind in ('allocation', 'reduction', 'demande', 'salaires', 'correction', 'reprise', 'epargne', 'utilisation'));

-- Une enveloppe Économies par service (pas pour la Préfecture).
insert into public.budget_envelopes(account_id, name, kind, sort_order)
select a.id, 'Économies', 'economies', 3 from public.budget_accounts a
where a.kind <> 'prefecture' and not exists (select 1 from public.budget_envelopes e where e.account_id = a.id and e.kind = 'economies')
on conflict (account_id, name) do update set kind = 'economies', active = true;

create or replace function private.budget_default_envelopes() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  insert into public.budget_envelopes(account_id, name, kind, sort_order) values (new.id, 'Salaires', 'salaires', 1), (new.id, 'Moyens', 'moyens', 2);
  if new.kind <> 'prefecture' then
    insert into public.budget_envelopes(account_id, name, kind, sort_order) values (new.id, 'Économies', 'economies', 3);
  end if;
  return null;
end $$;

-- Montant mis de côté ce mois-ci (mois civil, heure de Paris).
create or replace function private.savings_this_month(p_envelope uuid)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.budget_envelope_movements
  where envelope_id = p_envelope and kind = 'epargne'
    and (created_at at time zone 'Europe/Paris') >= date_trunc('month', now() at time zone 'Europe/Paris')
$$;

create or replace function private.envelopes_json(p_account uuid, p_only_active boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'kind', e.kind, 'active', e.active,
      'balance', private.envelope_balance(e.id),
      'allocated', (select coalesce(sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('allocation', 'reduction', 'reprise', 'correction')),
      'consumed', (select coalesce(-sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('demande', 'salaires')),
      'pending', (select coalesce(sum(r.amount), 0) from public.budget_requests r where r.account_id = e.account_id and r.status in ('recue', 'precisions', 'a_valider')
        and e.kind = case when r.nature = 'salaires' then 'salaires' else 'moyens' end),
      'monthlyCap', e.monthly_cap,
      'savedThisMonth', case when e.kind = 'economies' then private.savings_this_month(e.id) end)
    order by e.sort_order, e.name), '[]'::jsonb)
  from public.budget_envelopes e where e.account_id = p_account and (e.active or not p_only_active)
$$;

create or replace function private.savings_envelope(p_account uuid)
returns public.budget_envelopes language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes;
begin
  select * into e from public.budget_envelopes where account_id = p_account and kind = 'economies' and active order by sort_order limit 1 for update;
  if e.id is null then raise exception 'Ce service n''a pas d''enveloppe Économies' using errcode = 'P0002'; end if;
  return e;
end $$;

-- Ajouter aux économies : nouveau budget (p_source null) ou budget non dépensé d'une enveloppe (p_source = id de l'enveloppe).
create or replace function public.budget_savings_add(p_account uuid, p_amount bigint, p_source uuid default null, p_label text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes; s public.budget_envelopes; v_id uuid; v_month bigint;
  v_label text := coalesce(nullif(trim(coalesce(p_label, '')), ''), 'Mise de côté');
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  e := private.savings_envelope(p_account);
  v_month := private.savings_this_month(e.id);
  if e.monthly_cap is not null and v_month + p_amount > e.monthly_cap then
    raise exception 'Plafond mensuel d''économies atteint : % déjà économisés ce mois-ci sur % autorisés (reste %)',
      private.euro(v_month), private.euro(e.monthly_cap), private.euro(greatest(e.monthly_cap - v_month, 0)) using errcode = '22023', hint = 'cap';
  end if;
  if p_source is not null then
    select * into s from public.budget_envelopes where id = p_source;
    if s.id is null or s.account_id <> p_account or s.kind = 'economies' then raise exception 'Enveloppe d''origine invalide' using errcode = '22023'; end if;
    perform private.envelope_write(s.id, -p_amount, 'epargne', v_label || ' → Économies');
    v_label := v_label || ' (depuis ' || s.name || ')';
  end if;
  v_id := private.envelope_write(e.id, p_amount, 'epargne', v_label);
  perform private.audit('budget_savings_add', 'budget_envelope_movements', v_id::text, null,
    jsonb_build_object('service', private.budget_name(p_account, null), 'amount', p_amount, 'source', coalesce(s.name, 'nouveau budget')), 'budget', p_label);
  perform private.budget_event('budget_mouvement', 'env-' || v_id, p_account, '/budget/compte/' || p_account,
    jsonb_build_object('operation', 'Ajout aux économies', 'montant', private.euro(p_amount), 'enveloppe', private.envelope_name(e.id), 'libelle', v_label), null);
  return v_id;
end $$;

-- Utiliser les économies : reversées sur une autre enveloppe du service.
create or replace function public.budget_savings_use(p_account uuid, p_amount bigint, p_target uuid, p_label text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes; t public.budget_envelopes; v_id uuid;
  v_label text := coalesce(nullif(trim(coalesce(p_label, '')), ''), 'Utilisation des économies');
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  e := private.savings_envelope(p_account);
  select * into t from public.budget_envelopes where id = p_target;
  if t.id is null or t.account_id <> p_account or t.kind = 'economies' or not t.active then raise exception 'Enveloppe de destination invalide' using errcode = '22023'; end if;
  v_id := private.envelope_write(e.id, -p_amount, 'utilisation', v_label || ' → ' || t.name);
  perform private.envelope_write(t.id, p_amount, 'utilisation', v_label || ' (depuis Économies)');
  perform private.audit('budget_savings_use', 'budget_envelope_movements', v_id::text, null,
    jsonb_build_object('service', private.budget_name(p_account, null), 'amount', p_amount, 'target', t.name), 'budget', p_label);
  perform private.budget_event('budget_mouvement', 'env-' || v_id, p_account, '/budget/compte/' || p_account,
    jsonb_build_object('operation', 'Économies utilisées', 'montant', private.euro(p_amount), 'enveloppe', private.envelope_name(t.id), 'libelle', v_label), null);
  return v_id;
end $$;

-- Plafond mensuel d'économies (null = sans limite).
create or replace function public.budget_savings_cap_set(p_account uuid, p_cap bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes;
begin
  perform private.require_perm('budget.manage');
  if p_cap is not null and p_cap < 0 then raise exception 'Plafond invalide' using errcode = '22023'; end if;
  e := private.savings_envelope(p_account);
  update public.budget_envelopes set monthly_cap = p_cap where id = e.id;
  perform private.audit('budget_savings_cap', 'budget_envelopes', e.id::text, jsonb_build_object('monthly_cap', e.monthly_cap),
    jsonb_build_object('monthly_cap', p_cap), 'budget');
end $$;

-- Les économies ne s'allouent pas directement (sinon le plafond mensuel serait contourné).
create or replace function public.budget_envelope_adjust(p_envelope uuid, p_amount bigint, p_label text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.budget_envelopes; v_id uuid; v_label text := nullif(trim(coalesce(p_label, '')), '');
begin
  perform private.require_perm('budget.manage');
  if coalesce(p_amount, 0) = 0 then raise exception 'Montant non nul requis' using errcode = '22023'; end if;
  select * into e from public.budget_envelopes where id = p_envelope;
  if e.id is null then raise exception 'Enveloppe introuvable' using errcode = 'P0002'; end if;
  if not e.active then raise exception 'Enveloppe désactivée' using errcode = '22023'; end if;
  if e.kind = 'economies' and p_amount > 0 then
    raise exception 'Utilisez « Ajouter aux économies » : le plafond mensuel s''applique' using errcode = '22023';
  end if;
  v_label := coalesce(v_label, case when p_amount > 0 then 'Allocation' else 'Réduction' end);
  v_id := private.envelope_write(e.id, p_amount, case when p_amount > 0 then 'allocation' else 'reduction' end, v_label);
  perform private.audit('budget_envelope_adjust', 'budget_envelope_movements', v_id::text, null,
    jsonb_build_object('envelope', private.envelope_name(e.id), 'amount', p_amount), 'budget', v_label);
  perform private.budget_event('budget_mouvement', 'env-' || v_id, e.account_id, '/budget/compte/' || e.account_id,
    jsonb_build_object('operation', case when p_amount > 0 then 'Enveloppe allouée' else 'Enveloppe réduite' end, 'montant', private.euro(abs(p_amount)),
      'enveloppe', private.envelope_name(e.id), 'libelle', v_label), null);
  return v_id;
end $$;

grant execute on function public.budget_savings_add(uuid, bigint, uuid, text), public.budget_savings_use(uuid, bigint, uuid, text),
  public.budget_savings_cap_set(uuid, bigint) to authenticated;
