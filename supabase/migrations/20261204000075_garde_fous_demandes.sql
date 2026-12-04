-- Demandes d'accès service public / entreprise : garde-fous.
-- 1. Refuser un compte déjà rattaché à un service public ou une entreprise est bloqué
--    (cas de Pierre DE VILLIERS et Martin MARS, refusés comme demandes Préfecture).
-- 2. « Retirer des effectifs » conserve la demande service / entreprise d'une personne
--    rattachée, au lieu de la transformer en demande Préfecture vide.
CREATE OR REPLACE FUNCTION public.admin_set_account_status(p_user uuid, p_status account_status, p_reason text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO ''
AS $function$
declare v_old public.account_status; v_discord text; v_kind text;
begin
  perform private.require_perm('admin.users');
  if p_user = auth.uid() then
  raise exception 'Vous ne pouvez pas modifier le statut de votre propre compte' using errcode = '42501';
end if;
  select status, discord_id, access_kind into v_old, v_discord, v_kind from public.profiles where id = p_user for update;
  if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if v_old = p_status then return; end if;
  -- Refuser une personne déjà rattachée à un service public ou une entreprise coupe son accès par erreur :
  -- sa demande se traite dans Budget ou Entreprises, pas comme une demande Préfecture.
  if p_status = 'refused' and v_discord is not null and (
      exists (select 1 from public.budget_account_members m join public.budget_accounts b on b.id = m.account_id
              where m.discord_id = v_discord and m.revoked_at is null and b.active)
      or exists (select 1 from public.company_access c where c.discord_id = v_discord and c.revoked_at is null and not c.suspended
                 and c.valid_from <= now() and (c.valid_until is null or c.valid_until > now()))) then
    raise exception 'Cette personne est déjà rattachée à un service public ou à une entreprise : retirez-la d''abord dans Budget ou Entreprises' using errcode = '22023';
  end if;
  if p_status = 'approved' and v_discord is null then
  raise exception 'Impossible d''approuver un compte sans identifiant Discord' using errcode = '22023';
end if;
  if p_status in ('suspended', 'refused', 'revoked') and coalesce(trim(p_reason), '') = '' then
  raise exception 'Un motif est obligatoire' using errcode = '22023';
end if;
  update public.profiles set status = p_status,
  approved_at = case when p_status = 'approved' then now() else approved_at end,
  approved_by = case when p_status = 'approved' then auth.uid() else approved_by end
  where id = p_user;
  if v_old = 'approved' then perform private.assert_permission_admin_left(); end if;
  insert into public.access_events(user_id, action, from_status, to_status, reason, actor_id)
  values (p_user, 'status_changed', v_old, p_status, p_reason, auth.uid());
  perform private.audit('account_status', 'profiles', p_user::text,
  jsonb_build_object('status', v_old), jsonb_build_object('status', p_status), 'admin', p_reason);
  if p_status = 'approved' then
  if coalesce(v_kind, 'prefecture') = 'prefecture' then perform private.ensure_agent_for_profile(p_user); end if;
  perform private.notify(p_user, 'compte', 'Votre accès a été approuvé', null, '/', 'high');
end if;
end $function$;

CREATE OR REPLACE FUNCTION public.admin_reset_access(p_user uuid, p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare p public.profiles; a public.agents; v_agent text := 'aucune'; v_external boolean;
begin
  perform private.require_perm('admin.users');
  if p_user = auth.uid() then
    raise exception 'Vous ne pouvez pas retirer votre propre compte des effectifs' using errcode = '42501';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Un motif est obligatoire' using errcode = '22023'; end if;
  select * into p from public.profiles where id = p_user for update;
  if p.id is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;

  -- Fiche RH : retirée des effectifs (accès non autorisé pour ne pas être réapprouvé automatiquement).
  select * into a from public.agents where (profile_id = p.id or (p.discord_id is not null and discord_id = p.discord_id)) for update;
  if a.id is not null then
    perform private.audit('agent_remove', 'agents', a.id::text, to_jsonb(a), null, 'rh', 'Retrait des effectifs : ' || p_reason);
    if not private.agent_has_history(a.id) then
      perform set_config('app.allow_delete', 'agent_history', true);
      delete from public.agent_history where agent_id = a.id;
      delete from public.availability_slots where agent_id = a.id;
      delete from public.availability_settings where agent_id = a.id;
      delete from public.availability_exceptions where agent_id = a.id;
      perform set_config('app.allow_delete', 'agents', true);
      delete from public.agents where id = a.id;
      perform set_config('app.allow_delete', '', true);
      v_agent := 'supprimee';
    else
      update public.agents set access_granted = false, removed_at = coalesce(removed_at, now()), removed_reason = coalesce(removed_reason, p_reason),
        removed_by = coalesce(removed_by, auth.uid()), departure_date = coalesce(departure_date, current_date),
        departure_reason = coalesce(departure_reason, p_reason)
      where id = a.id;
      insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
      values (a.id, 'depart', jsonb_build_object('retire_des_effectifs', true, 'nouvelle_demande_acces', true), p_reason, auth.uid(), private.actor_name());
      v_agent := 'retiree';
    end if;
  end if;

  -- Compte : comme s'il n'avait jamais eu accès.
  delete from public.user_permissions where user_id = p.id;
  -- Personne rattachée à un service public ou une entreprise : sa demande correspondante est conservée,
  -- pour qu'elle ne réapparaisse pas comme une demande Préfecture vide.
  v_external := p.discord_id is not null and (
    exists (select 1 from public.budget_account_members m join public.budget_accounts b on b.id = m.account_id
            where m.discord_id = p.discord_id and m.revoked_at is null and b.active)
    or exists (select 1 from public.company_access c where c.discord_id = p.discord_id and c.revoked_at is null and not c.suspended
               and c.valid_from <= now() and (c.valid_until is null or c.valid_until > now())));
  update public.profiles set status = 'pending', grade_id = null, service_id = null,
    rp_name = case when v_external then rp_name end, first_name = case when v_external then first_name end,
    last_name = case when v_external then last_name end,
    access_kind = case when v_external and access_kind in ('service', 'entreprise') then access_kind end,
    company_name = case when v_external and access_kind in ('service', 'entreprise') then company_name end,
    request_note = null, requested_at = case when v_external then requested_at end,
    approved_at = null, approved_by = null
  where id = p.id;
  perform private.assert_permission_admin_left();

  insert into public.access_events(user_id, action, from_status, to_status, details, reason, actor_id)
  values (p.id, 'status_changed', p.status, 'pending', jsonb_build_object('retrait_effectifs', true, 'fiche_rh', v_agent,
    'avant', jsonb_build_object('nom', p.rp_name, 'grade_id', p.grade_id, 'service_id', p.service_id, 'type', p.access_kind)),
    'Retiré des effectifs, nouvelle demande d''accès requise : ' || p_reason, auth.uid());
  perform private.audit('account_reset', 'profiles', p.id::text,
    jsonb_build_object('status', p.status, 'rp_name', p.rp_name, 'grade_id', p.grade_id, 'service_id', p.service_id, 'access_kind', p.access_kind),
    jsonb_build_object('status', 'pending', 'fiche_rh', v_agent), 'admin', p_reason);
  perform private.notify(p.id, 'compte', 'Vous avez été retiré des effectifs : refaites une demande d''accès', null, '/', 'high');
  return v_agent;
end $function$;
