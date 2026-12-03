-- =============================================================================
-- 0059 — Espace citoyen.
--  * Informations citoyens et arrêtés préfectoraux, publiés depuis la Préfecture
--    (permission citizens.publish) et lisibles sans connexion (rôle anon).
--  * Demandes de rendez-vous des citoyens (connexion Discord, sans validation
--    du compte) auprès des agents qui ont ouvert leur agenda au public.
--    L'agent accepte (le rendez-vous entre au calendrier et en Sécurité comme
--    visiteur attendu), refuse ou propose un autre créneau ; le citoyen
--    accepte ou décline la contre-proposition.
-- =============================================================================

insert into public.permissions(code, category, label, description, sensitive) values
  ('citizens.publish', 'Espace citoyen', 'Publier les informations citoyens et les arrêtés',
   'Rédiger, publier, archiver les informations citoyens ; publier et abroger les arrêtés en vigueur', false)
on conflict (code) do nothing;
-- Ceux qui publient déjà les informations de la Préfecture la reçoivent d'office.
insert into public.user_permissions(user_id, permission_code)
select user_id, 'citizens.publish' from public.user_permissions where permission_code = 'info.publish'
on conflict do nothing;

-- Compte « citoyen » : connecté uniquement pour l'espace citoyen (pas de demande d'accès).
alter table public.profiles drop constraint if exists profiles_access_kind_check;
alter table public.profiles add constraint profiles_access_kind_check check (access_kind in ('prefecture', 'entreprise', 'service', 'citoyen'));

-- -----------------------------------------------------------------------------
-- Publications
-- -----------------------------------------------------------------------------
create table public.citizen_posts (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('information', 'arrete')),
  ref text unique,                                   -- arrêtés : AP-AAAA-NNN, attribué à la publication
  title text not null check (length(trim(title)) between 2 and 200),
  summary text check (summary is null or length(summary) <= 500),
  body text not null default '' check (length(body) <= 40000),
  category text check (category is null or length(category) <= 60),
  files jsonb not null default '[]' check (jsonb_typeof(files) = 'array'),
  status text not null default 'brouillon' check (status in ('brouillon', 'publie', 'archive', 'abroge')),
  pinned boolean not null default false,
  effective_from date,
  effective_until date,
  signed_by text check (signed_by is null or length(signed_by) <= 160),
  published_at timestamptz,
  ended_at timestamptz,
  end_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  check (effective_until is null or effective_from is null or effective_until >= effective_from),
  check (kind = 'arrete' or status <> 'abroge'),
  check (kind = 'information' or status <> 'archive')
);
create index citizen_posts_kind_idx on public.citizen_posts(kind, status, published_at desc);

alter table public.citizen_posts enable row level security;
revoke all on public.citizen_posts from anon, authenticated;
grant select on public.citizen_posts to authenticated;
create policy citizen_posts_staff on public.citizen_posts for select to authenticated using (private.has_perm('citizens.publish'));

-- Fichiers : seau public (les publications sont publiques par nature).
insert into storage.buckets (id, name, public, file_size_limit)
values ('citizen', 'citizen', true, 15728640)
on conflict (id) do nothing;
create policy citizen_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'citizen' and private.has_perm('citizens.publish') and name ~ '^[0-9a-f-]{36}/[^/]{1,160}$');

create or replace function private.citizen_arrete_state(p public.citizen_posts)
returns text language sql stable set search_path = '' as $$
  select case
    when p.status = 'abroge' then 'abroge'
    when p.status <> 'publie' then p.status
    when p.effective_from is not null and p.effective_from > (now() at time zone 'Europe/Paris')::date then 'a_venir'
    when p.effective_until is not null and p.effective_until < (now() at time zone 'Europe/Paris')::date then 'expire'
    else 'en_vigueur' end
$$;

-- Lecture publique : informations publiées, arrêtés publiés ou abrogés.
create or replace function public.citizen_posts_public(p_kind text)
returns table (id uuid, kind text, ref text, title text, summary text, body text, category text, files jsonb, pinned boolean,
  effective_from date, effective_until date, signed_by text, published_at timestamptz, ended_at timestamptz, end_reason text, state text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.kind, p.ref, p.title, p.summary, p.body, p.category, p.files, p.pinned, p.effective_from, p.effective_until,
    p.signed_by, p.published_at, p.ended_at, p.end_reason, private.citizen_arrete_state(p)
  from public.citizen_posts p
  where p.kind = p_kind and (p.status = 'publie' or (p.kind = 'arrete' and p.status = 'abroge'))
  order by p.pinned desc, p.published_at desc
  limit 500
$$;

-- p_data : kind, title, summary, body, category, files [{path,name,mime,size}], pinned,
--          effective_from, effective_until, signed_by.  p_publish : publier tout de suite.
create or replace function public.citizen_post_save(p_id uuid, p_data jsonb, p_publish boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  old public.citizen_posts; v public.citizen_posts; f jsonb; v_kind text := coalesce(p_data ->> 'kind', 'information');
  v_files jsonb := coalesce(p_data -> 'files', '[]'); v_year text; v_n int;
begin
  perform private.require_perm('citizens.publish');
  if v_kind not in ('information', 'arrete') then raise exception 'Type invalide' using errcode = '22023'; end if;
  if coalesce(length(trim(p_data ->> 'title')), 0) < 2 then raise exception 'Titre obligatoire' using errcode = '22023'; end if;
  if jsonb_typeof(v_files) <> 'array' or jsonb_array_length(v_files) > 20 then raise exception '20 fichiers au plus' using errcode = '22023'; end if;
  for f in select * from jsonb_array_elements(v_files) loop
    if not exists (select 1 from storage.objects where bucket_id = 'citizen' and name = f ->> 'path') then
      raise exception 'Fichier introuvable : %', f ->> 'name' using errcode = 'P0002';
    end if;
  end loop;
  if v_kind = 'arrete' and coalesce(trim(p_data ->> 'body'), '') = '' and jsonb_array_length(v_files) = 0 then
    raise exception 'Le texte de l''arrêté (ou un fichier) est obligatoire' using errcode = '22023';
  end if;
  if p_id is not null then
    select * into old from public.citizen_posts where id = p_id for update;
    if old.id is null then raise exception 'Publication introuvable' using errcode = 'P0002'; end if;
    if old.kind <> v_kind then raise exception 'Le type d''une publication ne peut pas changer' using errcode = '22023'; end if;
    if old.status = 'abroge' then raise exception 'Un arrêté abrogé ne peut plus être modifié' using errcode = '22023'; end if;
  end if;

  if p_id is null then
    insert into public.citizen_posts(kind, title, summary, body, category, files, pinned, effective_from, effective_until, signed_by, created_by, updated_by)
    values (v_kind, trim(p_data ->> 'title'), nullif(trim(p_data ->> 'summary'), ''), coalesce(p_data ->> 'body', ''), nullif(trim(p_data ->> 'category'), ''),
      v_files, coalesce((p_data ->> 'pinned')::boolean, false), nullif(p_data ->> 'effective_from', '')::date, nullif(p_data ->> 'effective_until', '')::date,
      nullif(trim(p_data ->> 'signed_by'), ''), auth.uid(), auth.uid())
    returning * into v;
  else
    update public.citizen_posts set title = trim(p_data ->> 'title'), summary = nullif(trim(p_data ->> 'summary'), ''), body = coalesce(p_data ->> 'body', ''),
      category = nullif(trim(p_data ->> 'category'), ''), files = v_files, pinned = coalesce((p_data ->> 'pinned')::boolean, false),
      effective_from = nullif(p_data ->> 'effective_from', '')::date, effective_until = nullif(p_data ->> 'effective_until', '')::date,
      signed_by = nullif(trim(p_data ->> 'signed_by'), ''), updated_by = auth.uid(), updated_at = now()
    where id = p_id returning * into v;
  end if;

  if p_publish and v.status in ('brouillon', 'archive') then
    if v.kind = 'arrete' and v.ref is null then
      perform pg_advisory_xact_lock(hashtext('citizen_arrete_ref'));
      v_year := to_char(now() at time zone 'Europe/Paris', 'YYYY');
      select coalesce(max(substr(ref, 9)::int), 0) + 1 into v_n from public.citizen_posts where ref like 'AP-' || v_year || '-%';
      v.ref := 'AP-' || v_year || '-' || lpad(v_n::text, 3, '0');
    end if;
    update public.citizen_posts set status = 'publie', ref = v.ref, published_at = coalesce(published_at, now()), ended_at = null, end_reason = null
    where id = v.id returning * into v;
  end if;

  perform private.audit(case when p_id is null then 'citizen_post_create' else 'citizen_post_update' end, 'citizen_posts', v.id::text,
    case when p_id is not null then to_jsonb(old) - 'body' end, to_jsonb(v) - 'body', 'citoyens');
  return v.id;
end $$;

-- p_action : publier | depublier (retour en brouillon) | archiver (information) | abroger (arrêté, motif obligatoire) | supprimer (brouillon jamais publié)
create or replace function public.citizen_post_action(p_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.citizen_posts; v_year text; v_n int; v_ref text;
begin
  perform private.require_perm('citizens.publish');
  select * into old from public.citizen_posts where id = p_id for update;
  if old.id is null then raise exception 'Publication introuvable' using errcode = 'P0002'; end if;
  if old.status = 'abroge' then raise exception 'Un arrêté abrogé est définitif' using errcode = '22023'; end if;
  case p_action
    when 'publier' then
      v_ref := old.ref;
      if old.kind = 'arrete' and v_ref is null then
        perform pg_advisory_xact_lock(hashtext('citizen_arrete_ref'));
        v_year := to_char(now() at time zone 'Europe/Paris', 'YYYY');
        select coalesce(max(substr(ref, 9)::int), 0) + 1 into v_n from public.citizen_posts where ref like 'AP-' || v_year || '-%';
        v_ref := 'AP-' || v_year || '-' || lpad(v_n::text, 3, '0');
      end if;
      update public.citizen_posts set status = 'publie', ref = v_ref, published_at = coalesce(published_at, now()), ended_at = null, end_reason = null,
        updated_by = auth.uid(), updated_at = now() where id = p_id;
    when 'depublier' then
      if old.kind = 'arrete' and old.ref is not null then
        raise exception 'Un arrêté publié ne se retire pas : abrogez-le' using errcode = '22023';
      end if;
      update public.citizen_posts set status = 'brouillon', updated_by = auth.uid(), updated_at = now() where id = p_id;
    when 'archiver' then
      if old.kind <> 'information' then raise exception 'Seules les informations s''archivent' using errcode = '22023'; end if;
      update public.citizen_posts set status = 'archive', ended_at = now(), end_reason = nullif(trim(p_reason), ''), updated_by = auth.uid(), updated_at = now() where id = p_id;
    when 'abroger' then
      if old.kind <> 'arrete' or old.status <> 'publie' then raise exception 'Seul un arrêté publié peut être abrogé' using errcode = '22023'; end if;
      if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de l''abrogation obligatoire' using errcode = '22023'; end if;
      update public.citizen_posts set status = 'abroge', ended_at = now(), end_reason = trim(p_reason), updated_by = auth.uid(), updated_at = now() where id = p_id;
    when 'supprimer' then
      if old.status <> 'brouillon' or old.ref is not null then raise exception 'Seul un brouillon jamais publié peut être supprimé' using errcode = '22023'; end if;
      delete from public.citizen_posts where id = p_id;
    else raise exception 'Action inconnue' using errcode = '22023';
  end case;
  perform private.audit('citizen_post_' || p_action, 'citizen_posts', p_id::text, to_jsonb(old) - 'body', null, 'citoyens', p_reason);
end $$;

-- -----------------------------------------------------------------------------
-- Rendez-vous citoyens
-- -----------------------------------------------------------------------------
alter table public.availability_settings add column public_booking boolean not null default false;

create or replace function public.availability_set_public(p_agent uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_edit_availability(p_agent) then raise exception 'Vous ne pouvez modifier que vos propres disponibilités' using errcode = '42501'; end if;
  insert into public.availability_settings(agent_id, public_booking, updated_by) values (p_agent, coalesce(p_enabled, false), auth.uid())
  on conflict (agent_id) do update set public_booking = excluded.public_booking, updated_by = excluded.updated_by, updated_at = now();
  perform private.audit('availability_public', 'availability', p_agent::text, null, jsonb_build_object('public', p_enabled), 'calendrier');
end $$;

create table public.citizen_appointments (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  citizen_id uuid not null references public.profiles(id) on delete cascade,
  citizen_last_name text not null check (length(trim(citizen_last_name)) between 1 and 80),
  citizen_first_name text not null check (length(trim(citizen_first_name)) between 1 and 80),
  agent_id uuid not null references public.agents(id),
  reason text not null check (length(trim(reason)) between 3 and 500),
  requested_start timestamptz not null,
  duration_minutes int not null check (duration_minutes between 5 and 480),
  proposed_start timestamptz,
  scheduled_start timestamptz,                       -- horaire du rendez-vous accepté (suit le calendrier)
  status text not null default 'en_attente' check (status in ('en_attente', 'contre_proposition', 'accepte', 'refuse', 'annule')),
  agent_note text check (agent_note is null or length(agent_note) <= 500),
  appointment_id uuid references public.appointments(id) on delete set null,
  history jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index citizen_appointments_citizen_idx on public.citizen_appointments(citizen_id, created_at desc);
create index citizen_appointments_agent_idx on public.citizen_appointments(agent_id, status);
create unique index citizen_appointments_appt_idx on public.citizen_appointments(appointment_id) where appointment_id is not null;

alter table public.citizen_appointments enable row level security;
revoke all on public.citizen_appointments from anon, authenticated;
grant select on public.citizen_appointments to authenticated;
create policy citizen_appt_self on public.citizen_appointments for select to authenticated using (citizen_id = auth.uid());
create policy citizen_appt_agent on public.citizen_appointments for select to authenticated using (private.is_my_agent_id(agent_id));
create policy citizen_appt_staff on public.citizen_appointments for select to authenticated using (private.has_any_perm(array['calendar.read', 'calendar.write']));

create or replace function private.citizen_appt_log(p_id uuid, p_action text, p_note text default null)
returns void language sql security definer set search_path = '' as $$
  update public.citizen_appointments set updated_at = now(),
    history = history || jsonb_build_array(jsonb_build_object('at', now(), 'action', p_action, 'note', p_note, 'by', private.actor_name()))
  where id = p_id
$$;

create or replace function private.agent_profile(p_agent uuid)
returns uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.agents a join public.profiles p on p.discord_id = a.discord_id where a.id = p_agent
$$;

create or replace function private.agent_display(p_agent uuid)
returns text language sql stable security definer set search_path = '' as $$
  select a.first_name || ' ' || upper(a.last_name) from public.agents a where a.id = p_agent
$$;

create or replace function private.paris_dt(p timestamptz)
returns text language sql stable set search_path = '' as $$
  select to_char(p at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
$$;

-- Agents ouverts aux demandes des citoyens.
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
  order by s.name nulls last, a.last_name, a.first_name
$$;

create or replace function private.free_slots(p_agent uuid, p_day date, p_duration int default null)
returns table (starts_at timestamptz, ends_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare v_step int; v_dur int;
begin
  select coalesce(slot_minutes, 30) into v_step from public.availability_settings where agent_id = p_agent;
  v_step := coalesce(v_step, 30); v_dur := coalesce(p_duration, v_step);
  return query
  select t, t + make_interval(mins => v_dur) from (
    select generate_series((p_day::timestamp + sl.start_time) at time zone 'Europe/Paris',
      ((p_day::timestamp + sl.end_time + case when sl.end_time <= sl.start_time then interval '1 day' else interval '0' end) at time zone 'Europe/Paris')
        - make_interval(mins => v_dur), make_interval(mins => v_step)) t
    from public.availability_slots sl where sl.agent_id = p_agent and sl.weekday = extract(isodow from p_day)::int
  ) x
  where t > now() and private.availability_problem(p_agent, t, t + make_interval(mins => v_dur)) is null
    and private.appointment_conflict(p_agent, t, t + make_interval(mins => v_dur), null) is null
  order by t;
end $$;

-- Créneaux libres proposés aux citoyens (hors créneaux déjà demandés par un autre citoyen).
create or replace function public.citizen_free_slots(p_agent uuid, p_day date)
returns table (starts_at timestamptz, ends_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.citizen_booking_agents() b where b.id = p_agent) then
    raise exception 'Cet agent ne reçoit pas de demandes de rendez-vous' using errcode = '22023';
  end if;
  if p_day < (now() at time zone 'Europe/Paris')::date or p_day > (now() at time zone 'Europe/Paris')::date + 60 then return; end if;
  return query
  select f.starts_at, f.ends_at from private.free_slots(p_agent, p_day, null) f
  where f.starts_at > now() + interval '30 minutes'
    and not exists (select 1 from public.citizen_appointments c where c.agent_id = p_agent
      and ((c.status = 'en_attente' and tstzrange(c.requested_start, c.requested_start + make_interval(mins => c.duration_minutes)) && tstzrange(f.starts_at, f.ends_at))
        or (c.status = 'contre_proposition' and tstzrange(c.proposed_start, c.proposed_start + make_interval(mins => c.duration_minutes)) && tstzrange(f.starts_at, f.ends_at))));
end $$;

create or replace function public.citizen_appointment_request(p_agent uuid, p_start timestamptz, p_last_name text, p_first_name text, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_status text; v_dur int; v_id uuid; v_ref text; v_problem text;
begin
  if v_uid is null then raise exception 'Connectez-vous avec Discord pour demander un rendez-vous' using errcode = '42501'; end if;
  select status into v_status from public.profiles where id = v_uid;
  if v_status is null or v_status in ('suspended', 'refused', 'revoked') then raise exception 'Votre compte ne permet pas de demander un rendez-vous' using errcode = '42501'; end if;
  if coalesce(length(trim(p_last_name)), 0) = 0 or coalesce(length(trim(p_first_name)), 0) = 0 then raise exception 'Nom et prénom obligatoires' using errcode = '22023'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'Indiquez le motif du rendez-vous' using errcode = '22023'; end if;
  if (select count(*) from public.citizen_appointments where citizen_id = v_uid and status in ('en_attente', 'contre_proposition')) >= 3 then
    raise exception 'Vous avez déjà 3 demandes en attente : patientez ou annulez-en une' using errcode = '22023';
  end if;
  select slot_minutes into v_dur from public.availability_settings where agent_id = p_agent;
  if not exists (select 1 from public.citizen_free_slots(p_agent, (p_start at time zone 'Europe/Paris')::date) s where s.starts_at = p_start) then
    v_problem := coalesce(private.appointment_conflict(p_agent, p_start, p_start + make_interval(mins => coalesce(v_dur, 30)), null),
      private.availability_problem(p_agent, p_start, p_start + make_interval(mins => coalesce(v_dur, 30))));
    raise exception 'Ce créneau n''est plus disponible%', coalesce(' (' || v_problem || ')', '') using errcode = '22023';
  end if;
  v_ref := private.new_ref('RC');
  insert into public.citizen_appointments(ref, citizen_id, citizen_last_name, citizen_first_name, agent_id, reason, requested_start, duration_minutes)
  values (v_ref, v_uid, upper(trim(p_last_name)), initcap(trim(p_first_name)), p_agent, trim(p_reason), p_start, coalesce(v_dur, 30))
  returning id into v_id;
  perform private.citizen_appt_log(v_id, 'demande');
  update public.profiles set access_kind = 'citoyen', first_name = coalesce(first_name, initcap(trim(p_first_name))), last_name = coalesce(last_name, upper(trim(p_last_name)))
  where id = v_uid and access_kind is null and requested_at is null;
  perform private.notify(private.agent_profile(p_agent), 'calendrier',
    'Demande de rendez-vous citoyen : ' || initcap(trim(p_first_name)) || ' ' || upper(trim(p_last_name)),
    private.paris_dt(p_start) || ' — ' || trim(p_reason), '/rendez-vous-citoyens?id=' || v_id, 'high', 'citizen_appointments', v_id::text);
  return v_id;
end $$;

-- Crée le rendez-vous du calendrier (visiteur attendu) pour une demande acceptée.
create or replace function private.citizen_appt_book(p_id uuid, p_start timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments; a public.appointments; v_conflict text; v_discord text;
begin
  select * into c from public.citizen_appointments where id = p_id;
  if p_start <= now() then raise exception 'Ce créneau est déjà passé' using errcode = '22023'; end if;
  v_conflict := private.appointment_conflict(c.agent_id, p_start, p_start + make_interval(mins => c.duration_minutes), null);
  if v_conflict is not null then raise exception 'Ce créneau n''est plus libre : %', v_conflict using errcode = '22023'; end if;
  select discord_id into v_discord from public.profiles where id = c.citizen_id;
  insert into public.appointments(ref, visitor_last_name, visitor_first_name, visitor_discord_id, reason, starts_at, ends_at, duration_minutes,
    host_agent_id, service_id, notes, expected_visitor, created_by)
  select private.new_ref('RDV'), c.citizen_last_name, c.citizen_first_name, case when v_discord ~ '^[0-9]{5,25}$' then v_discord end, c.reason,
    p_start, p_start + make_interval(mins => c.duration_minutes), c.duration_minutes, c.agent_id, ag.service_id,
    'Demande citoyenne ' || c.ref, true, auth.uid()
  from public.agents ag where ag.id = c.agent_id
  returning * into a;
  insert into public.appointment_history(appointment_id, action, after, reason, actor_id, actor_name)
  values (a.id, 'creation', to_jsonb(a), 'Demande citoyenne ' || c.ref, auth.uid(), private.actor_name());
  update public.citizen_appointments set status = 'accepte', appointment_id = a.id, scheduled_start = p_start where id = p_id;
  return a.id;
end $$;

-- Réponse de l'agent concerné : accepter | refuser | proposer (p_start).
create or replace function public.citizen_appointment_decide(p_id uuid, p_decision text, p_note text default null, p_start timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments; v_title text; v_problem text;
begin
  select * into c from public.citizen_appointments where id = p_id for update;
  if c.id is null then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if not (private.is_my_agent_id(c.agent_id) or private.has_perm('calendar.write')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if c.status not in ('en_attente', 'contre_proposition') then raise exception 'Cette demande a déjà reçu une réponse définitive' using errcode = '22023'; end if;
  case p_decision
    when 'accepter' then
      if c.status <> 'en_attente' then raise exception 'Une contre-proposition attend la réponse du citoyen' using errcode = '22023'; end if;
      perform private.citizen_appt_book(p_id, c.requested_start);
      update public.citizen_appointments set agent_note = nullif(trim(p_note), '') where id = p_id;
      v_title := 'Rendez-vous accepté : ' || private.paris_dt(c.requested_start);
    when 'refuser' then
      update public.citizen_appointments set status = 'refuse', agent_note = nullif(trim(p_note), '') where id = p_id;
      v_title := 'Demande de rendez-vous refusée';
    when 'proposer' then
      if p_start is null or p_start <= now() then raise exception 'Choisissez un créneau à venir' using errcode = '22023'; end if;
      v_problem := private.appointment_conflict(c.agent_id, p_start, p_start + make_interval(mins => c.duration_minutes), null);
      if v_problem is not null then raise exception '%', v_problem using errcode = '22023'; end if;
      update public.citizen_appointments set status = 'contre_proposition', proposed_start = p_start, agent_note = nullif(trim(p_note), '') where id = p_id;
      v_title := 'Autre créneau proposé : ' || private.paris_dt(p_start);
    else raise exception 'Décision inconnue' using errcode = '22023';
  end case;
  perform private.citizen_appt_log(p_id, p_decision, nullif(trim(p_note), ''));
  perform private.notify(c.citizen_id, 'calendrier', v_title, 'Demande ' || c.ref || ' auprès de ' || private.agent_display(c.agent_id) || coalesce(' — ' || nullif(trim(p_note), ''), ''),
    '/citoyens/rendez-vous', 'high', 'citizen_appointments', p_id::text);
  perform private.audit('citizen_appointment_' || p_decision, 'citizen_appointments', p_id::text, jsonb_build_object('status', c.status),
    jsonb_build_object('decision', p_decision, 'creneau', coalesce(p_start, c.requested_start)), 'calendrier', p_note);
end $$;

-- Le citoyen accepte ou décline la contre-proposition.
create or replace function public.citizen_appointment_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments;
begin
  select * into c from public.citizen_appointments where id = p_id for update;
  if c.id is null or c.citizen_id is distinct from auth.uid() then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if c.status <> 'contre_proposition' then raise exception 'Aucune contre-proposition en attente' using errcode = '22023'; end if;
  if p_accept then
    perform private.citizen_appt_book(p_id, c.proposed_start);
    perform private.citizen_appt_log(p_id, 'contre_proposition_acceptee');
  else
    update public.citizen_appointments set status = 'annule' where id = p_id;
    perform private.citizen_appt_log(p_id, 'contre_proposition_declinee');
  end if;
  perform private.notify(private.agent_profile(c.agent_id), 'calendrier',
    case when p_accept then 'Créneau accepté par ' else 'Créneau décliné par ' end || c.citizen_first_name || ' ' || c.citizen_last_name,
    private.paris_dt(c.proposed_start) || ' — ' || c.reason, '/rendez-vous-citoyens?id=' || p_id, 'normal', 'citizen_appointments', p_id::text);
end $$;

-- Annulation par le citoyen (avant ou après acceptation).
create or replace function public.citizen_appointment_cancel(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments;
begin
  select * into c from public.citizen_appointments where id = p_id for update;
  if c.id is null or c.citizen_id is distinct from auth.uid() then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if c.status not in ('en_attente', 'contre_proposition', 'accepte') then raise exception 'Cette demande est déjà close' using errcode = '22023'; end if;
  update public.citizen_appointments set status = 'annule' where id = p_id;
  perform private.citizen_appt_log(p_id, 'annulation', nullif(trim(p_reason), ''));
  if c.appointment_id is not null then
    update public.appointments set status = 'annule' where id = c.appointment_id and status in ('prevu', 'confirme');
    if found then
      insert into public.appointment_history(appointment_id, action, before, after, reason, actor_id, actor_name)
      values (c.appointment_id, 'statut', jsonb_build_object('status', 'prevu'), jsonb_build_object('status', 'annule'),
        'Annulé par le citoyen' || coalesce(' : ' || nullif(trim(p_reason), ''), ''), auth.uid(), private.actor_name());
    end if;
  end if;
  perform private.notify(private.agent_profile(c.agent_id), 'calendrier', 'Rendez-vous citoyen annulé : ' || c.citizen_first_name || ' ' || c.citizen_last_name,
    private.paris_dt(coalesce(c.scheduled_start, c.proposed_start, c.requested_start)) || coalesce(' — ' || nullif(trim(p_reason), ''), ''),
    '/rendez-vous-citoyens?id=' || p_id, 'normal', 'citizen_appointments', p_id::text);
end $$;

-- Le calendrier reste la référence : annulation ou déplacement côté Préfecture répercuté au citoyen.
create or replace function private.citizen_appt_sync()
returns trigger language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments;
begin
  select * into c from public.citizen_appointments where appointment_id = new.id;
  if c.id is null or c.status <> 'accepte' then return null; end if;
  if new.status = 'annule' and old.status <> 'annule' then
    update public.citizen_appointments set status = 'annule' where id = c.id;
    perform private.citizen_appt_log(c.id, 'annulation_prefecture');
    perform private.notify(c.citizen_id, 'calendrier', 'Rendez-vous annulé par la Préfecture', 'Demande ' || c.ref || ' du ' || private.paris_dt(old.starts_at),
      '/citoyens/rendez-vous', 'high', 'citizen_appointments', c.id::text);
  elsif new.starts_at <> old.starts_at then
    update public.citizen_appointments set scheduled_start = new.starts_at where id = c.id;
    perform private.citizen_appt_log(c.id, 'deplacement', private.paris_dt(new.starts_at));
    perform private.notify(c.citizen_id, 'calendrier', 'Rendez-vous déplacé au ' || private.paris_dt(new.starts_at), 'Demande ' || c.ref,
      '/citoyens/rendez-vous', 'high', 'citizen_appointments', c.id::text);
  end if;
  return null;
end $$;
create trigger appointments_citizen_sync after update on public.appointments for each row execute function private.citizen_appt_sync();

-- Liste des demandes pour l'agent connecté (ou tout le calendrier avec calendar.read / calendar.write).
create or replace function public.citizen_appointments_inbox()
returns table (id uuid, ref text, citizen_name text, discord_username text, agent_id uuid, agent_name text, reason text, requested_start timestamptz,
  duration_minutes int, proposed_start timestamptz, scheduled_start timestamptz, status text, agent_note text, appointment_id uuid,
  history jsonb, created_at timestamptz, mine boolean)
language sql stable security definer set search_path = '' as $$
  select c.id, c.ref, c.citizen_first_name || ' ' || c.citizen_last_name, p.discord_username, c.agent_id, private.agent_display(c.agent_id), c.reason,
    c.requested_start, c.duration_minutes, c.proposed_start, c.scheduled_start, c.status, c.agent_note, c.appointment_id, c.history, c.created_at,
    private.is_my_agent_id(c.agent_id)
  from public.citizen_appointments c left join public.profiles p on p.id = c.citizen_id
  where private.is_my_agent_id(c.agent_id) or private.has_any_perm(array['calendar.read', 'calendar.write'])
  order by (c.status = 'en_attente') desc, c.created_at desc
  limit 300
$$;

-- Demandes du citoyen connecté.
create or replace function public.citizen_my_appointments()
returns table (id uuid, ref text, agent_name text, service text, reason text, requested_start timestamptz, duration_minutes int,
  proposed_start timestamptz, scheduled_start timestamptz, status text, agent_note text, history jsonb, created_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, c.ref, private.agent_display(c.agent_id), s.name, c.reason, c.requested_start, c.duration_minutes, c.proposed_start,
    c.scheduled_start, c.status, c.agent_note, c.history, c.created_at
  from public.citizen_appointments c join public.agents a on a.id = c.agent_id left join public.services s on s.id = a.service_id
  where c.citizen_id = auth.uid()
  order by c.created_at desc
  limit 100
$$;

revoke all on function public.citizen_posts_public(text), public.citizen_booking_agents(), public.citizen_free_slots(uuid, date),
  public.citizen_post_save(uuid, jsonb, boolean), public.citizen_post_action(uuid, text, text), public.availability_set_public(uuid, boolean),
  public.citizen_appointment_request(uuid, timestamptz, text, text, text), public.citizen_appointment_decide(uuid, text, text, timestamptz),
  public.citizen_appointment_respond(uuid, boolean), public.citizen_appointment_cancel(uuid, text), public.citizen_appointments_inbox(),
  public.citizen_my_appointments() from public;
grant execute on function public.citizen_posts_public(text), public.citizen_booking_agents(), public.citizen_free_slots(uuid, date) to anon, authenticated;
grant execute on function public.citizen_post_save(uuid, jsonb, boolean), public.citizen_post_action(uuid, text, text), public.availability_set_public(uuid, boolean),
  public.citizen_appointment_request(uuid, timestamptz, text, text, text), public.citizen_appointment_decide(uuid, text, text, timestamptz),
  public.citizen_appointment_respond(uuid, boolean), public.citizen_appointment_cancel(uuid, text), public.citizen_appointments_inbox(),
  public.citizen_my_appointments() to authenticated;
