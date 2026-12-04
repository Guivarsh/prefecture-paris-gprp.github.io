-- =============================================================================
-- 0063 — Seconde validation au choix : droit « budget.decide_alone ».
--
-- * Une personne ayant ce droit décide sans seconde validation, quel que soit
--   le montant : sa décision est appliquée immédiatement.
-- * Elle peut aussi confirmer une décision en attente de seconde validation,
--   y compris la sienne.
-- * Le droit s'attribue par personne ou par grade (matrice des droits).
-- =============================================================================

insert into public.permissions(code, category, label, description, sensitive) values
  ('budget.decide_alone', 'Budget', 'Décider sans seconde validation',
   'Les décisions sur les demandes de moyens sont appliquées immédiatement, même au-delà du seuil de double validation ; peut confirmer une décision en attente', true)
on conflict (code) do nothing;

create or replace function public.budget_request_decide(p_request uuid, p_lines jsonb, p_comment text default null,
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
  if v_total > 0 and coalesce((v_dv ->> 'actif')::boolean, false) and v_total > coalesce((v_dv ->> 'seuil')::bigint, 0)
     and not private.has_perm('budget.decide_alone') then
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

create or replace function public.budget_request_validate(p_request uuid, p_approve boolean, p_comment text default null)
returns text language plpgsql security definer set search_path = '' as $$
declare r public.budget_requests;
begin
  perform private.require_perm('budget.decide');
  select * into r from public.budget_requests where id = p_request for update;
  if r.id is null or r.status <> 'a_valider' then raise exception 'Demande introuvable ou pas en attente de validation' using errcode = 'P0002'; end if;
  if r.first_decision_by = auth.uid() and not private.has_perm('budget.decide_alone') then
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
