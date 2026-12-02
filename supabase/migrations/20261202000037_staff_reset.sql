-- =============================================================================
-- Retrait des effectifs avec nouvelle demande d'accès
-- Contrairement à la révocation, le compte n'est pas bloqué : il revient à
-- l'état d'un compte qui n'a jamais eu accès (en attente, demande vierge,
-- sans grade, service ni permission) et la personne doit refaire une demande.
-- La fiche RH est retirée des effectifs (supprimée si elle n'a aucun
-- historique) ; elle est rétablie si la nouvelle demande est approuvée.
-- =============================================================================

create or replace function public.admin_reset_access(p_user uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare p public.profiles; a public.agents; v_agent text := 'aucune';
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
  update public.profiles set status = 'pending', grade_id = null, service_id = null, rp_name = null,
    first_name = null, last_name = null, access_kind = null, company_name = null, request_note = null, requested_at = null,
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
end $$;

-- À l'approbation d'une nouvelle demande, une fiche RH retirée est rétablie.
create or replace function private.ensure_agent_for_profile(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.profiles; a public.agents; v_id uuid; v_after jsonb;
begin
  select * into p from public.profiles where id = p_user;
  if p.discord_id is null or p.first_name is null or p.last_name is null then return null; end if;
  select * into a from public.agents where discord_id = p.discord_id;
  v_id := a.id;
  if v_id is null then
    insert into public.agents(discord_id, last_name, first_name, grade_id, service_id, arrival_date, access_granted, created_by, profile_id)
    values (p.discord_id, upper(p.last_name), initcap(p.first_name), p.grade_id, p.service_id, current_date, true, auth.uid(), p.id)
    returning id into v_id;
    select to_jsonb(x) - array['created_at', 'updated_at'] into v_after from public.agents x where id = v_id;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_id, 'creation', v_after, 'Fiche créée à l''approbation de la demande d''accès', auth.uid(),
      (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid()));
    perform private.audit('agent_create', 'agents', v_id::text, null, v_after, 'rh', 'Approbation de la demande d''accès');
  elsif a.removed_at is not null or a.departure_date is not null then
    update public.agents set removed_at = null, removed_reason = null, removed_by = null, departure_date = null, departure_reason = null,
      arrival_date = current_date, access_granted = true, profile_id = p.id,
      last_name = upper(p.last_name), first_name = initcap(p.first_name),
      grade_id = coalesce(p.grade_id, a.grade_id), service_id = coalesce(p.service_id, a.service_id)
    where id = v_id;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_id, 'retour', jsonb_build_object('arrival_date', current_date), 'Nouvelle demande d''accès approuvée', auth.uid(), private.actor_name());
    perform private.audit('agent_return', 'agents', v_id::text, null, null, 'rh', 'Nouvelle demande d''accès approuvée');
  end if;
  return v_id;
end $$;

grant execute on function public.admin_reset_access(uuid, text) to authenticated;
