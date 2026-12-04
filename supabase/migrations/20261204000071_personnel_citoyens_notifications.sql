-- =============================================================================
-- Personnel de la Préfecture / comptes extérieurs ; demandes des citoyens ;
-- effacement des notifications.
-- -----------------------------------------------------------------------------
-- 1. Les dirigeants d'entreprise et les membres des services publics ont un
--    compte « approuvé » ; ils étaient donc traités comme du personnel par
--    private.is_approved() (annuaire, annonces « Préfecture », organigramme,
--    règlement, tâches, messagerie, formations, disponibilités…). is_approved()
--    désigne désormais le seul personnel ; require_approved() garde son sens
--    (compte validé) pour les réglages personnels.
-- 2. Permission citizens.requests : recevoir les demandes de rendez-vous des
--    citoyens (attribuée d'office au personnel actuel, retirable).
-- 3. notifications_clear : supprimer ses notifications (toutes ou lues).
-- =============================================================================

-- Personnel : compte approuvé avec grade, service interne ou permission ; ou
-- compte Préfecture sans lien avec une entreprise ni un service public.
create or replace function private.is_prefecture_staff(p_user uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p where p.id = p_user and p.status = 'approved'
      and (p.grade_id is not null or p.service_id is not null
           or exists (select 1 from public.user_permissions up where up.user_id = p.id)
           or (coalesce(p.access_kind, 'prefecture') = 'prefecture'
               and not exists (select 1 from public.company_access a where a.discord_id = p.discord_id and a.revoked_at is null)
               and not exists (select 1 from public.budget_account_members m where m.discord_id = p.discord_id and m.revoked_at is null))))
$$;

create or replace function private.is_approved()
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_prefecture_staff(auth.uid())
$$;

create or replace function private.require_approved()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentification requise' using errcode = '28000'; end if;
  if not exists (select 1 from public.profiles where id = auth.uid() and status = 'approved') then
    raise exception 'Compte non approuvé' using errcode = '42501';
  end if;
end $$;

-- Annuaire : le personnel ne voit que le personnel.
drop policy if exists profiles_directory on public.profiles;
create policy profiles_directory on public.profiles for select to authenticated
  using (private.is_approved() and private.is_prefecture_staff(id));

-- Messagerie : conversations directes entre membres du personnel uniquement.
create or replace function private.require_staff_target(p_other uuid) returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_approved() then raise exception 'Réservé au personnel de la Préfecture' using errcode = '42501'; end if;
  if not private.is_prefecture_staff(p_other) then raise exception 'Destinataire introuvable' using errcode = 'P0002'; end if;
end $$;

-- Recherche globale : volet « personnel » réservé au personnel.
create or replace function public.global_search(p_q text)
returns table (kind text, id text, title text, subtitle text, link text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  q text := public.fold_text(trim(coalesce(p_q, '')));
  pat text;
  v_uid uuid := auth.uid();
  v_staff boolean := false;
begin
  if length(q) < 2 then return; end if;
  if length(q) > 80 then q := left(q, 80); end if;
  pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  -- Publications citoyennes (publiques)
  return query
  select 'citoyen'::text, p.id::text, coalesce(p.ref || ' — ', '') || p.title,
    case when p.kind = 'arrete' then 'Arrêté · ' || case p.state when 'en_vigueur' then 'en vigueur' when 'a_venir' then 'à venir' when 'abroge' then 'abrogé' else 'expiré' end
      else 'Information citoyenne' end,
    case when p.kind = 'arrete' then '/citoyens/arretes/' else '/citoyens/informations/' end || p.id
  from public.citizen_posts_public('arrete') p
  where public.fold_text(coalesce(p.ref, '') || ' ' || p.title || ' ' || coalesce(p.summary, '') || ' ' || coalesce(p.category, '')) like pat
  union all
  select * from (
    select 'citoyen'::text, p.id::text, p.title, 'Information citoyenne'::text, '/citoyens/informations/' || p.id
    from public.citizen_posts_public('information') p
    where public.fold_text(p.title || ' ' || coalesce(p.summary, '') || ' ' || coalesce(p.category, '')) like pat
    limit 6) x
  limit 8;

  if v_uid is null then return; end if;
  v_staff := private.is_prefecture_staff(v_uid);

  -- Agents
  begin
    return query
    select 'agent'::text, a.id::text, a.first_name || ' ' || upper(a.last_name),
      concat_ws(' · ', a.matricule, a.position, case when a.departure_date is not null then 'parti' end), '/rh/agents/' || a.id
    from public.agents a
    where a.removed_at is null and public.fold_text(a.first_name || ' ' || a.last_name || ' ' || a.last_name || ' ' || a.first_name || ' ' || a.matricule || ' ' || a.discord_id) like pat
    order by a.departure_date nulls first, a.last_name limit 6;
  exception when insufficient_privilege then null; end;

  -- Entreprises
  begin
    return query
    select 'entreprise'::text, c.id::text, c.name, concat_ws(' · ', c.code, c.activity, case when not c.active then 'inactive' end), '/entreprise/' || c.id
    from public.companies c
    where public.fold_text(c.name || ' ' || c.code || ' ' || coalesce(c.activity, '') || ' ' || array_to_string(c.aliases, ' ')) like pat
    order by c.active desc, c.name limit 6;
  exception when insufficient_privilege then null; end;

  -- Services publics (comptes budgétaires)
  begin
    return query
    select 'service'::text, b.id::text, b.name, 'Service public · ' || b.code, '/budget/compte/' || b.id
    from public.budget_accounts b
    where public.fold_text(b.name || ' ' || b.code) like pat
    order by b.active desc, b.name limit 6;
  exception when insufficient_privilege then null; end;

  -- Contrats
  begin
    return query
    select 'contrat'::text, ct.id::text, ct.ref || ' — ' || coalesce(a.first_name || ' ' || upper(a.last_name), ''),
      initcap(replace(ct.kind, '_', ' ')) || ' · ' || replace(ct.status, '_', ' '),
      case when private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign']) then '/rh/contrats/' else '/mes-contrats/' end || ct.id
    from public.contracts ct left join public.agents a on a.id = ct.agent_id
    where public.fold_text(ct.ref || ' ' || coalesce(a.first_name || ' ' || a.last_name, '')) like pat
    order by ct.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Déclarations fiscales
  begin
    return query
    select 'declaration'::text, d.id::text, d.ref || ' — ' || c.name, 'Déclaration · ' || d.period || ' · ' || replace(d.status, '_', ' '),
      case when private.has_any_perm(array['finance.read', 'finance.declarations']) then '/fiscalite/declarations/' || d.id else '/entreprise/' || d.company_id end
    from public.tax_declarations d join public.companies c on c.id = d.company_id
    where public.fold_text(d.ref || ' ' || c.name || ' ' || d.period) like pat
    order by d.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Licences et autorisations
  begin
    return query
    select 'licence'::text, l.id::text, l.ref || ' — ' || t.name, concat_ws(' · ', coalesce(c.name, l.requester_name), l.number, l.status), '/autorisations/' || l.id
    from public.licence_requests l join public.licence_types t on t.id = l.type_id left join public.companies c on c.id = l.company_id
    where public.fold_text(l.ref || ' ' || coalesce(l.number, '') || ' ' || t.name || ' ' || coalesce(c.name, '') || ' ' || coalesce(l.requester_name, '')) like pat
    order by l.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Rendez-vous
  begin
    return query
    select 'rendez_vous'::text, ap.id::text, coalesce(ap.visitor_first_name || ' ', '') || ap.visitor_last_name,
      'Rendez-vous · ' || to_char(ap.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ' · ' || ap.status, '/calendrier?rdv=' || ap.id
    from public.appointments ap
    where public.fold_text(ap.ref || ' ' || ap.visitor_last_name || ' ' || coalesce(ap.visitor_first_name, '') || ' ' || ap.reason) like pat
    order by ap.starts_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Demandes de rendez-vous citoyennes
  begin
    return query
    select 'demande_citoyen'::text, ca.id::text, ca.citizen_first_name || ' ' || ca.citizen_last_name,
      'Demande ' || ca.ref || ' · ' || replace(ca.status, '_', ' '),
      case when ca.citizen_id = v_uid then '/citoyens/rendez-vous' else '/rendez-vous-citoyens?id=' || ca.id end
    from public.citizen_appointments ca
    where public.fold_text(ca.ref || ' ' || ca.citizen_first_name || ' ' || ca.citizen_last_name || ' ' || ca.reason) like pat
    order by ca.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Identités citoyennes (agents habilités)
  begin
    return query
    select 'identite'::text, ci.profile_id::text, split_part(ci.first_name, ',', 1) || ' ' || ci.last_name, 'Carte n° ' || ci.id_number || ' · ' || replace(ci.status, '_', ' '),
      '/identites-citoyens?id=' || ci.profile_id
    from public.citizen_identities ci
    where ci.profile_id <> v_uid and public.fold_text(ci.first_name || ' ' || ci.last_name || ' ' || ci.id_number) like pat
    order by ci.submitted_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Visiteurs (registre)
  begin
    return query
    select 'visiteur'::text, v.id::text, coalesce(v.first_name || ' ', '') || v.last_name, concat_ws(' · ', v.ref, v.organization), '/securite/visiteurs/' || v.id
    from public.visitors v
    where v.merged_into is null and public.fold_text(v.ref || ' ' || v.last_name || ' ' || coalesce(v.first_name, '') || ' ' || coalesce(v.organization, '') || ' ' || coalesce(v.discord_id, '')) like pat
    order by v.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Signalements
  begin
    return query
    select 'signalement'::text, w.id::text, coalesce(w.first_name || ' ', '') || coalesce(w.last_name, ''), concat_ws(' · ', w.ref, w.level, w.status), '/securite/signalements'
    from public.watchlist_entries w
    where public.fold_text(w.ref || ' ' || coalesce(w.last_name, '') || ' ' || coalesce(w.first_name, '') || ' ' || coalesce(array_to_string(w.aliases, ' '), '')) like pat
    limit 6;
  exception when insufficient_privilege then null; end;

  -- Documents
  begin
    return query
    select 'document'::text, dc.id::text, dc.title, concat_ws(' · ', dc.ref, dc.category), '/documents'
    from public.documents dc
    where dc.status <> 'archive' and public.fold_text(dc.ref || ' ' || dc.title || ' ' || coalesce(dc.category, '') || ' ' || coalesce(dc.description, '')) like pat
    order by dc.pinned desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Informations internes
  begin
    return query
    select 'information'::text, an.id::text, an.title, case an.kind when 'note_service' then 'Note de service' else 'Information' end || ' · ' || to_char(an.published_at at time zone 'Europe/Paris', 'DD/MM/YYYY'),
      '/informations/' || an.id
    from public.announcements an
    where an.archived_at is null and public.fold_text(an.title || ' ' || an.body) like pat
    order by an.published_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Tâches
  begin
    return query
    select 'tache'::text, tk.id::text, tk.title, 'Tâche · ' || replace(tk.status, '_', ' '), '/taches'
    from public.tasks tk
    where public.fold_text(tk.title || ' ' || coalesce(tk.description, '')) like pat
    order by tk.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Comptes (administration)
  if v_staff and private.has_perm('admin.users') then
    return query
    select 'compte'::text, pr.id::text, coalesce(pr.rp_name, pr.discord_username, 'Compte'), concat_ws(' · ', pr.discord_username, pr.status), '/admin/comptes/' || pr.id
    from public.profiles pr
    where public.fold_text(coalesce(pr.rp_name, '') || ' ' || coalesce(pr.discord_username, '') || ' ' || coalesce(pr.discord_id, '')) like pat
    order by pr.created_at desc limit 6;
  end if;
end $$;

create or replace function public.conversation_open_direct(p_other uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_key text; v uuid;
begin
  perform private.require_approved();
  if p_other = auth.uid() then raise exception 'Choisissez un autre destinataire' using errcode = '22023'; end if;
  perform private.require_staff_target(p_other);
  v_key := least(auth.uid()::text, p_other::text) || ':' || greatest(auth.uid()::text, p_other::text);
  select id into v from public.conversations where direct_key = v_key;
  if v is null then
    insert into public.conversations(kind, direct_key, created_by) values ('direct', v_key, auth.uid()) returning id into v;
    insert into public.conversation_members(conversation_id, profile_id, added_by) values (v, auth.uid(), auth.uid()), (v, p_other, auth.uid());
  end if;
  return v;
end $$;

create or replace function public.task_people()
returns table (profile_id uuid, full_name text) language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_approved() then raise exception 'Compte non validé' using errcode = '42501'; end if;
  return query select p.id, coalesce(a.first_name || ' ' || upper(a.last_name), p.rp_name, p.discord_username, 'Compte')
  from public.profiles p left join public.agents a on a.discord_id = p.discord_id and a.departure_date is null
  where private.is_prefecture_staff(p.id) order by 2;
end $$;

-- -----------------------------------------------------------------------------
-- Demandes des citoyens : permission dédiée.
-- -----------------------------------------------------------------------------
insert into public.permissions(code, category, label, description, sensitive) values
  ('citizens.requests', 'Espace citoyen', 'Recevoir les demandes des citoyens',
   'Être proposé aux citoyens pour un rendez-vous et traiter ses demandes (page « Demandes des citoyens »).', false)
on conflict (code) do nothing;
insert into public.user_permissions(user_id, permission_code)
  select p.id, 'citizens.requests' from public.profiles p where private.is_prefecture_staff(p.id)
on conflict do nothing;

create or replace function public.citizen_booking_agents()
returns table (id uuid, name text, grade text, service text, "position" text, slot_minutes int, note text)
language sql stable security definer set search_path = '' as $$
  select a.id, a.first_name || ' ' || upper(a.last_name), g.name, s.name, a.position, st.slot_minutes, st.note
  from public.availability_settings st
  join public.agents a on a.id = st.agent_id
  left join public.grades g on g.id = a.grade_id
  left join public.services s on s.id = a.service_id
  where st.public_booking and st.accepting and a.departure_date is null and a.removed_at is null
    and exists (select 1 from public.availability_slots sl where sl.agent_id = a.id)
    and private.agent_profile(a.id) in (select * from private.holders_of('citizens.requests'))
  order by s.name nulls last, a.last_name, a.first_name
$$;

create or replace function public.citizen_appointments_inbox()
returns table (id uuid, ref text, citizen_name text, discord_username text, agent_id uuid, agent_name text, reason text, requested_start timestamptz,
  duration_minutes int, proposed_start timestamptz, scheduled_start timestamptz, status text, agent_note text, appointment_id uuid,
  history jsonb, created_at timestamptz, mine boolean, birth_date date, id_number text, identity_verified boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.ref, c.citizen_first_name || ' ' || c.citizen_last_name, p.discord_username, c.agent_id, private.agent_display(c.agent_id), c.reason,
    c.requested_start, c.duration_minutes, c.proposed_start, c.scheduled_start, c.status, c.agent_note, c.appointment_id, c.history, c.created_at,
    private.is_my_agent_id(c.agent_id), ci.birth_date, ci.id_number, coalesce(ci.status = 'verifie', false)
  from public.citizen_appointments c left join public.profiles p on p.id = c.citizen_id
  left join public.citizen_identities ci on ci.profile_id = c.citizen_id
  where (private.is_my_agent_id(c.agent_id) and private.has_perm('citizens.requests')) or private.has_any_perm(array['calendar.read', 'calendar.write'])
  order by (c.status = 'en_attente') desc, c.created_at desc
  limit 300
$$;

create or replace function public.availability_set_public(p_agent uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_edit_availability(p_agent) then raise exception 'Vous ne pouvez modifier que vos propres disponibilités' using errcode = '42501'; end if;
  if coalesce(p_enabled, false) and private.agent_profile(p_agent) not in (select * from private.holders_of('citizens.requests')) then
    raise exception 'Cet agent n''a pas la permission « Demandes des citoyens »' using errcode = '42501';
  end if;
  insert into public.availability_settings(agent_id, public_booking, updated_by) values (p_agent, coalesce(p_enabled, false), auth.uid())
  on conflict (agent_id) do update set public_booking = excluded.public_booking, updated_by = excluded.updated_by, updated_at = now();
  perform private.audit('availability_public', 'availability', p_agent::text, null, jsonb_build_object('public', p_enabled), 'calendrier');
end $$;

-- -----------------------------------------------------------------------------
-- Effacer ses notifications (toutes, ou seulement celles déjà lues).
-- -----------------------------------------------------------------------------
create or replace function public.notifications_clear(p_only_read boolean default false)
returns int language plpgsql security definer set search_path = '' as $$
declare v int;
begin
  if auth.uid() is null then raise exception 'Authentification requise' using errcode = '28000'; end if;
  delete from public.notifications where user_id = auth.uid() and (not coalesce(p_only_read, false) or read_at is not null);
  get diagnostics v = row_count;
  return v;
end $$;
revoke execute on function public.notifications_clear(boolean) from public, anon;
grant execute on function public.notifications_clear(boolean) to authenticated;

-- Annonces « Préfecture » déjà notifiées aux comptes extérieurs : retirées.
delete from public.notifications n where n.link like '/informations%' and not private.is_prefecture_staff(n.user_id)
  and exists (select 1 from public.profiles p where p.id = n.user_id and p.status = 'approved');
