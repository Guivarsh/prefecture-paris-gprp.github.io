-- =============================================================================
-- 0042 — Double validation des demandes de moyens.
--
-- * Réglage « budget.double_validation » : {"actif": true, "seuil": 50000}.
-- * Une décision dont le montant accordé dépasse le seuil passe au statut
--   « a_valider » : rien n'est prélevé ni versé. Une AUTRE personne ayant
--   budget.decide valide (les mouvements sont alors passés) ou rejette (la
--   demande revient « reçue », sans décision).
-- =============================================================================

alter table public.budget_requests drop constraint budget_requests_status_check;
alter table public.budget_requests add constraint budget_requests_status_check
  check (status in ('recue', 'precisions', 'a_valider', 'accordee', 'partielle', 'refusee', 'annulee'));
alter table public.budget_requests
  add column pending_status text check (pending_status in ('accordee', 'partielle', 'refusee')),
  add column decision_pay boolean,
  add column decision_overdraft boolean,
  add column first_decision_by uuid references public.profiles(id),
  add column first_decision_by_name text,
  add column first_decision_at timestamptz;

insert into public.settings_versions(key, version, value, reason)
select 'budget.double_validation', 1, '{"actif": true, "seuil": 50000}'::jsonb, 'Règle reprise de l''ancien outil : double validation au-delà de 50 000 €'
where not exists (select 1 from public.settings_versions where key = 'budget.double_validation');

create or replace function private.budget_dv()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(private.setting('budget.double_validation'), '{"actif": false, "seuil": 0}'::jsonb)
$$;

create or replace function public.budget_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return jsonb_build_object('doubleValidation', private.budget_dv());
end $$;

create or replace function public.budget_double_validation_save(p_active boolean, p_threshold bigint, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_version int; v_old jsonb := private.budget_dv(); v_new jsonb;
begin
  perform private.require_perm('budget.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if coalesce(p_threshold, -1) < 0 then raise exception 'Seuil positif ou nul requis' using errcode = '22023'; end if;
  v_new := jsonb_build_object('actif', coalesce(p_active, false), 'seuil', p_threshold);
  select coalesce(max(version), 0) + 1 into v_version from public.settings_versions where key = 'budget.double_validation';
  insert into public.settings_versions(key, version, value, reason, created_by) values ('budget.double_validation', v_version, v_new, trim(p_reason), auth.uid());
  perform private.audit('setting_change', 'settings', 'budget.double_validation', v_old, v_new, 'budget', p_reason);
end $$;

create or replace function private.envelopes_json(p_account uuid, p_only_active boolean)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', e.id, 'name', e.name, 'kind', e.kind, 'active', e.active,
      'balance', private.envelope_balance(e.id),
      'allocated', (select coalesce(sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('allocation', 'reduction', 'reprise', 'correction')),
      'consumed', (select coalesce(-sum(amount), 0) from public.budget_envelope_movements x where x.envelope_id = e.id and x.kind in ('demande', 'salaires')),
      'pending', (select coalesce(sum(r.amount), 0) from public.budget_requests r where r.account_id = e.account_id and r.status in ('recue', 'precisions', 'a_valider')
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
    'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions', 'a_valider')),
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
      'pendingRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions', 'a_valider')),
      'urgentRequests', (select count(*) from public.budget_requests r where r.account_id = a.id and r.status in ('recue', 'precisions', 'a_valider') and r.urgency = 'urgente'))
    order by a.sort_order, a.name) from public.budget_accounts a), '[]'::jsonb);
end $$;

-- Exécution d'une décision enregistrée (prélèvement, virement, notification, bulletin).
create or replace function private.budget_request_apply(p_request uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture');
  v_paid boolean := false; v_t uuid := gen_random_uuid(); v_label text;
begin
  select * into r from public.budget_requests where id = p_request for update;
  if coalesce(r.amount_granted, 0) > 0 then
    v_label := 'Demande ' || r.ref || ' — ' || r.object;
    perform private.envelope_write(r.envelope_id, -r.amount_granted, 'demande', v_label, r.id, coalesce(r.decision_overdraft, false));
    if coalesce(r.decision_pay, true) and v_pref is not null and r.account_id <> v_pref then
      perform private.budget_write(v_pref, null, -r.amount_granted, 'demande', v_label || ' → ' || private.budget_name(r.account_id, null), r.ref, v_t, r.id, null, coalesce(r.decision_overdraft, false));
      perform private.budget_write(r.account_id, null, r.amount_granted, 'demande', v_label, r.ref, v_t, r.id);
      v_paid := true;
    end if;
  end if;
  update public.budget_requests set status = r.pending_status, pending_status = null,
    paid_from_prefecture = case when coalesce(r.amount_granted, 0) > 0 then v_paid end,
    decided_by = auth.uid(), decided_by_name = private.actor_name(), decided_at = now()
  where id = r.id;
  perform private.budget_notify_members(r.account_id, 'Décision sur ' || r.ref || ' : ' || case r.pending_status when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' else 'refusée' end,
    '/budget/demande/' || r.id, 'dm-decide-' || r.id);
  perform private.budget_document('decision', r.account_id, r.id, null);
  return r.pending_status;
end $$;

drop function public.budget_request_decide(uuid, jsonb, text, uuid, boolean, boolean);
create function public.budget_request_decide(p_request uuid, p_lines jsonb, p_comment text default null,
  p_envelope uuid default null, p_allow_overdraft boolean default false, p_pay boolean default true)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests; v_dec jsonb := '[]'::jsonb; i int; asked jsonb; got jsonb; v_q bigint; v_p bigint; v_total bigint := 0;
  v_status text; v_env uuid; v_full boolean := true; v_pref uuid := (select id from public.budget_accounts where kind = 'prefecture');
  v_dv jsonb;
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
  end if;
  update public.budget_requests set decision_lines = v_dec, amount_granted = v_total, decision_comment = nullif(trim(coalesce(p_comment, '')), ''),
    envelope_id = v_env, pending_status = v_status, decision_pay = coalesce(p_pay, true), decision_overdraft = coalesce(p_allow_overdraft, false),
    first_decision_by = auth.uid(), first_decision_by_name = private.actor_name(), first_decision_at = now()
  where id = r.id;
  v_dv := private.budget_dv();
  if v_total > 0 and coalesce((v_dv ->> 'actif')::boolean, false) and v_total > coalesce((v_dv ->> 'seuil')::bigint, 0) then
    update public.budget_requests set status = 'a_valider' where id = r.id;
    perform private.audit('budget_request_decide', 'budget_requests', r.id::text, null,
      jsonb_build_object('status', 'a_valider', 'proposed', v_status, 'granted', v_total), 'budget', p_comment);
    perform private.notify_perm('budget.decide', 'budget', 'Seconde validation requise : ' || r.ref || ' (' || private.euro(v_total) || ')', null,
      '/budget/demande/' || r.id, 'high', 'budget_requests', r.id::text, 'dm-dv-' || r.id || '-' || extract(epoch from now())::bigint);
    return 'a_valider';
  end if;
  perform private.audit('budget_request_decide', 'budget_requests', r.id::text, null,
    jsonb_build_object('status', v_status, 'granted', v_total), 'budget', p_comment);
  return private.budget_request_apply(r.id);
end $$;

-- Seconde validation (autre personne que l'auteur de la décision).
create or replace function public.budget_request_validate(p_request uuid, p_approve boolean, p_comment text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests;
begin
  perform private.require_perm('budget.decide');
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null or r.status <> 'a_valider' then raise exception 'Demande introuvable ou pas en attente de validation' using errcode = 'P0002'; end if;
  if r.first_decision_by = auth.uid() then
    raise exception 'La seconde validation doit être faite par une autre personne que l''auteur de la décision' using errcode = '42501';
  end if;
  if coalesce(p_approve, false) then
    perform private.audit('budget_request_validate', 'budget_requests', r.id::text, null,
      jsonb_build_object('approved', true, 'firstDecision', r.first_decision_by_name, 'granted', r.amount_granted), 'budget', p_comment);
    return private.budget_request_apply(r.id);
  end if;
  if coalesce(trim(p_comment), '') = '' then raise exception 'Motif obligatoire pour rejeter la décision' using errcode = '22023'; end if;
  update public.budget_requests set status = 'recue', pending_status = null, decision_lines = null, amount_granted = null, decision_comment = null,
    envelope_id = null, decision_pay = null, decision_overdraft = null where id = r.id;
  perform private.audit('budget_request_validate', 'budget_requests', r.id::text, null,
    jsonb_build_object('approved', false, 'firstDecision', r.first_decision_by_name), 'budget', p_comment);
  if r.first_decision_by is not null then
    perform private.notify(r.first_decision_by, 'budget', 'Décision rejetée en seconde validation : ' || r.ref, trim(p_comment),
      '/budget/demande/' || r.id, 'high', 'budget_requests', r.id::text, 'dm-dv-rej-' || r.id || '-' || extract(epoch from now())::bigint);
  end if;
  return 'recue';
end $$;

grant execute on function public.budget_settings(), public.budget_double_validation_save(boolean, bigint, text),
  public.budget_request_decide(uuid, jsonb, text, uuid, boolean, boolean), public.budget_request_validate(uuid, boolean, text) to authenticated;
