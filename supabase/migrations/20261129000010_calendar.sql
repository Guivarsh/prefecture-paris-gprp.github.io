-- =============================================================================
-- 0010 — Calendrier, disponibilités, visiteurs attendus (§19, §20, §21).
-- Heures interprétées dans le fuseau Europe/Paris. Jours ISO : 1 = lundi … 7 = dimanche.
-- Une plage dont la fin est antérieure ou égale au début se termine le
-- lendemain (ex. 21:30 → 01:00, présent dans la sauvegarde).
-- =============================================================================

create table public.availability_settings (
  agent_id uuid primary key references public.agents(id),
  accepting boolean not null default true,
  slot_minutes int not null default 30 check (slot_minutes between 5 and 480),
  note text,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now()
);

create table public.availability_slots (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  weekday int not null check (weekday between 1 and 7),
  start_time time not null,
  end_time time not null,
  check (start_time <> end_time)
);
create index availability_slots_agent_idx on public.availability_slots(agent_id, weekday);

-- Indisponibilités, congés, fermetures (agent_id nul = fermeture de la Préfecture).
create table public.availability_exceptions (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid references public.agents(id),
  kind text not null check (kind in ('indisponible', 'conge', 'fermeture')),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  reason text,
  cancelled_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at)
);

create table public.appointments (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  visitor_last_name text not null check (length(trim(visitor_last_name)) between 1 and 80),
  visitor_first_name text,
  visitor_birth_date date check (visitor_birth_date is null or visitor_birth_date between date '1900-01-01' and current_date),
  visitor_discord_id text check (visitor_discord_id is null or visitor_discord_id ~ '^[0-9]{5,25}$'),
  organization text,
  reason text not null check (length(trim(reason)) between 1 and 500),
  starts_at timestamptz not null,
  duration_minutes int not null check (duration_minutes between 5 and 720),
  ends_at timestamptz not null,
  host_agent_id uuid references public.agents(id),
  service_id uuid references public.services(id),
  notes text,
  status text not null default 'prevu' check (status in ('prevu', 'confirme', 'annule', 'termine', 'absent')),
  expected_visitor boolean not null default false,
  override_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (host_agent_id is not null or service_id is not null)
);
create index appointments_time_idx on public.appointments(starts_at);
create index appointments_host_idx on public.appointments(host_agent_id, starts_at);
create trigger appointments_touch before update on public.appointments for each row execute function private.touch_updated_at();
create or replace function private.appointment_end()
returns trigger language plpgsql as $$
begin new.ends_at := new.starts_at + make_interval(mins => new.duration_minutes); return new; end $$;
create trigger appointments_end before insert or update of starts_at, duration_minutes on public.appointments
  for each row execute function private.appointment_end();
create trigger appointments_nodelete before delete on public.appointments for each row execute function private.forbid_delete();

create table public.appointment_history (
  id bigint generated always as identity primary key,
  appointment_id uuid not null references public.appointments(id),
  action text not null check (action in ('creation', 'modification', 'deplacement', 'statut', 'derogation')),
  before jsonb, after jsonb, reason text,
  actor_id uuid references public.profiles(id), actor_name text,
  at timestamptz not null default now()
);

-- Espace Sécurité : visiteurs attendus, alimentés automatiquement (§21).
create table public.expected_visitors (
  id uuid primary key default gen_random_uuid(),
  appointment_id uuid unique references public.appointments(id),
  visitor_last_name text not null,
  visitor_first_name text,
  visitor_birth_date date,
  visitor_discord_id text,
  organization text,
  expected_at timestamptz not null,
  host_name text,
  service_name text,
  authorized_reason text not null,
  status text not null default 'attendu' check (status in ('attendu', 'arrive', 'absent', 'annule')),
  updated_at timestamptz not null default now()
);
create table public.expected_visitor_history (
  id bigint generated always as identity primary key,
  expected_visitor_id uuid not null references public.expected_visitors(id),
  change text not null, before jsonb, after jsonb, at timestamptz not null default now()
);
create trigger expected_visitors_nodelete before delete on public.expected_visitors for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Disponibilités : vérification
-- -----------------------------------------------------------------------------
create or replace function private.availability_problem(p_agent uuid, p_start timestamptz, p_end timestamptz)
returns text language plpgsql stable security definer set search_path = '' as $$
declare
  s public.availability_settings; v_local_start timestamp := p_start at time zone 'Europe/Paris';
  v_local_end timestamp := p_end at time zone 'Europe/Paris'; v_ok boolean;
begin
  if exists (select 1 from public.availability_exceptions e where e.agent_id is null and e.cancelled_at is null
             and tstzrange(e.starts_at, e.ends_at) && tstzrange(p_start, p_end)) then
    return 'La Préfecture est fermée sur ce créneau';
  end if;
  if p_agent is null then return null; end if;
  select * into s from public.availability_settings where agent_id = p_agent;
  if s.agent_id is not null and not s.accepting then return 'L''agent a désactivé la prise de rendez-vous'; end if;
  if exists (select 1 from public.availability_exceptions e where e.agent_id = p_agent and e.cancelled_at is null
             and tstzrange(e.starts_at, e.ends_at) && tstzrange(p_start, p_end)) then
    return 'L''agent est indisponible (absence ou congé) sur ce créneau';
  end if;
  -- Le rendez-vous doit tenir entièrement dans une plage (jour J ou plage de nuit commencée la veille).
  select exists (
    select 1 from public.availability_slots sl
    cross join generate_series(v_local_start::date - 1, v_local_start::date, interval '1 day') d
    where sl.agent_id = p_agent and sl.weekday = extract(isodow from d)::int
      and v_local_start >= d::date + sl.start_time
      and v_local_end <= d::date + sl.end_time + case when sl.end_time <= sl.start_time then interval '1 day' else interval '0' end
  ) into v_ok;
  if not v_ok then
    return case when not exists (select 1 from public.availability_slots where agent_id = p_agent)
      then 'L''agent n''a défini aucune disponibilité' else 'Créneau hors des disponibilités de l''agent' end;
  end if;
  return null;
end $$;

create or replace function private.appointment_conflict(p_agent uuid, p_start timestamptz, p_end timestamptz, p_exclude uuid)
returns text language sql stable security definer set search_path = '' as $$
  select 'Conflit avec le rendez-vous ' || a.ref || ' (' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM HH24:MI') || ')'
  from public.appointments a
  where p_agent is not null and a.host_agent_id = p_agent and a.status in ('prevu', 'confirme')
    and (p_exclude is null or a.id <> p_exclude) and tstzrange(a.starts_at, a.ends_at) && tstzrange(p_start, p_end)
  order by a.starts_at limit 1
$$;

create or replace function private.can_edit_availability(p_agent uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_perm('calendar.override') or private.is_my_agent_id(p_agent)
$$;

-- -----------------------------------------------------------------------------
-- Synchronisation des visiteurs attendus avec l'espace Sécurité
-- -----------------------------------------------------------------------------
create or replace function private.sync_expected_visitor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ev public.expected_visitors; v_new jsonb; v_status text; v_change text;
begin
  select * into ev from public.expected_visitors where appointment_id = new.id;
  if not new.expected_visitor and ev.id is null then return new; end if;
  v_status := case when new.status = 'annule' or not new.expected_visitor then 'annule'
                   when new.status = 'absent' then 'absent'
                   when ev.status = 'arrive' then 'arrive' else 'attendu' end;
  v_new := jsonb_build_object('visitor_last_name', new.visitor_last_name, 'visitor_first_name', new.visitor_first_name,
    'expected_at', new.starts_at, 'status', v_status, 'authorized_reason', new.reason,
    'host_name', (select first_name || ' ' || upper(last_name) from public.agents where id = new.host_agent_id),
    'service_name', (select name from public.services where id = new.service_id));
  if ev.id is null then
    insert into public.expected_visitors(appointment_id, visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id,
      organization, expected_at, host_name, service_name, authorized_reason, status)
    values (new.id, new.visitor_last_name, new.visitor_first_name, new.visitor_birth_date, new.visitor_discord_id, new.organization,
      new.starts_at, v_new ->> 'host_name', v_new ->> 'service_name', new.reason, v_status)
    returning * into ev;
    insert into public.expected_visitor_history(expected_visitor_id, change, after) values (ev.id, 'creation', v_new);
    perform private.notify_perm('security.visitors', 'securite', 'Visiteur attendu : ' || new.visitor_last_name || ' — '
      || to_char(new.starts_at at time zone 'Europe/Paris', 'DD/MM à HH24:MI'), new.reason, '/securite/attendus', 'normal',
      'expected_visitors', ev.id::text, 'ev-new-' || ev.id);
  else
    v_change := case when v_status = 'annule' and ev.status <> 'annule' then 'annulation'
                     when new.starts_at is distinct from ev.expected_at then 'deplacement' else 'modification' end;
    if (to_jsonb(ev) - array['id', 'appointment_id', 'updated_at', 'visitor_birth_date', 'visitor_discord_id', 'organization']) @> v_new then
      return new;
    end if;
    insert into public.expected_visitor_history(expected_visitor_id, change, before, after)
    values (ev.id, v_change, to_jsonb(ev) - array['id', 'appointment_id'], v_new);
    update public.expected_visitors set visitor_last_name = new.visitor_last_name, visitor_first_name = new.visitor_first_name,
      visitor_birth_date = new.visitor_birth_date, visitor_discord_id = new.visitor_discord_id, organization = new.organization,
      expected_at = new.starts_at, host_name = v_new ->> 'host_name', service_name = v_new ->> 'service_name',
      authorized_reason = new.reason, status = v_status, updated_at = now()
    where id = ev.id;
    perform private.notify_perm('security.visitors', 'securite',
      case v_change when 'annulation' then 'Visite annulée : ' when 'deplacement' then 'Visite déplacée : ' else 'Visite modifiée : ' end
      || new.visitor_last_name || ' — ' || to_char(new.starts_at at time zone 'Europe/Paris', 'DD/MM à HH24:MI'),
      null, '/securite/attendus', case when v_change = 'annulation' then 'high' else 'normal' end,
      'expected_visitors', ev.id::text, 'ev-' || v_change || '-' || ev.id || '-' || extract(epoch from now())::bigint);
  end if;
  return new;
end $$;
create trigger appointments_sync_security after insert or update on public.appointments
  for each row execute function private.sync_expected_visitor();

create or replace function private.notify_host(p_appt public.appointments, p_title text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select p.id into v from public.agents a join public.profiles p on p.discord_id = a.discord_id where a.id = p_appt.host_agent_id;
  if v is not null and v <> coalesce(auth.uid(), '00000000-0000-0000-0000-000000000000') then
    perform private.notify(v, 'calendrier', p_title, p_appt.reason, '/calendrier?rdv=' || p_appt.id, 'normal', 'appointments', p_appt.id::text);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- RPC
-- -----------------------------------------------------------------------------
create or replace function public.availability_save(p_agent uuid, p_accepting boolean, p_slot_minutes int, p_note text, p_slots jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare x jsonb; v_before jsonb;
begin
  if not private.can_edit_availability(p_agent) then raise exception 'Vous ne pouvez modifier que vos propres disponibilités' using errcode = '42501'; end if;
  select jsonb_agg(to_jsonb(s) - 'id' - 'agent_id' order by weekday, start_time) into v_before from public.availability_slots s where agent_id = p_agent;
  delete from public.availability_slots where agent_id = p_agent;
  for x in select * from jsonb_array_elements(coalesce(p_slots, '[]')) loop
    insert into public.availability_slots(agent_id, weekday, start_time, end_time)
    values (p_agent, (x ->> 'weekday')::int, (x ->> 'start')::time, (x ->> 'end')::time);
  end loop;
  insert into public.availability_settings(agent_id, accepting, slot_minutes, note, updated_by)
  values (p_agent, coalesce(p_accepting, true), coalesce(p_slot_minutes, 30), nullif(trim(p_note), ''), auth.uid())
  on conflict (agent_id) do update set accepting = excluded.accepting, slot_minutes = excluded.slot_minutes, note = excluded.note,
    updated_by = excluded.updated_by, updated_at = now();
  perform private.audit('availability_save', 'availability', p_agent::text, v_before, p_slots, 'calendrier');
end $$;

create or replace function public.availability_exception_add(p_agent uuid, p_kind text, p_starts timestamptz, p_ends timestamptz, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  if p_agent is null then perform private.require_perm('calendar.override');
  elsif not private.can_edit_availability(p_agent) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  insert into public.availability_exceptions(agent_id, kind, starts_at, ends_at, reason, created_by)
  values (p_agent, p_kind, p_starts, p_ends, nullif(trim(p_reason), ''), auth.uid()) returning id into v;
  perform private.audit('availability_exception_add', 'availability_exceptions', v::text, null,
    jsonb_build_object('agent', p_agent, 'kind', p_kind, 'du', p_starts, 'au', p_ends), 'calendrier', p_reason);
  return v;
end $$;

create or replace function public.availability_exception_cancel(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.availability_exceptions;
begin
  select * into e from public.availability_exceptions where id = p_id;
  if e.id is null then raise exception 'Introuvable' using errcode = 'P0002'; end if;
  if (e.agent_id is null and not private.has_perm('calendar.override')) or (e.agent_id is not null and not private.can_edit_availability(e.agent_id)) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  update public.availability_exceptions set cancelled_at = now() where id = p_id;
  perform private.audit('availability_exception_cancel', 'availability_exceptions', p_id::text, to_jsonb(e), null, 'calendrier');
end $$;

-- p_data : visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id, organization, reason,
--          starts_at, duration_minutes, host_agent_id, service_id, notes, expected_visitor
create or replace function public.appointment_save(p_id uuid, p_data jsonb, p_override_reason text default null, p_change_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  old public.appointments; a public.appointments; v_start timestamptz := (p_data ->> 'starts_at')::timestamptz;
  v_dur int := coalesce((p_data ->> 'duration_minutes')::int, 30); v_host uuid := nullif(p_data ->> 'host_agent_id', '')::uuid;
  v_end timestamptz; v_problem text; v_conflict text; v_override boolean := false; v_id uuid;
begin
  perform private.require_perm('calendar.write');
  if v_start is null then raise exception 'Date et heure obligatoires' using errcode = '22023'; end if;
  if v_dur < 5 or v_dur > 720 then raise exception 'Durée invalide (5 à 720 minutes)' using errcode = '22023'; end if;
  v_end := v_start + make_interval(mins => v_dur);
  if p_id is not null then
    select * into old from public.appointments where id = p_id for update;
    if old.id is null then raise exception 'Rendez-vous introuvable' using errcode = 'P0002'; end if;
    if old.status in ('annule', 'termine', 'absent') then raise exception 'Un rendez-vous clôturé ne peut plus être modifié' using errcode = '22023'; end if;
    if coalesce(trim(p_change_reason), '') = '' then raise exception 'Motif de la modification obligatoire' using errcode = '22023'; end if;
  elsif v_start < now() - interval '1 hour' then
    raise exception 'Impossible de créer un rendez-vous dans le passé' using errcode = '22023';
  end if;
  -- Disponibilités et conflits (vérifiés si l'horaire ou l'agent change)
  if p_id is null or old.starts_at <> v_start or old.duration_minutes <> v_dur or old.host_agent_id is distinct from v_host then
    v_problem := private.availability_problem(v_host, v_start, v_end);
    v_conflict := private.appointment_conflict(v_host, v_start, v_end, p_id);
    if v_problem is not null or v_conflict is not null then
      if not private.has_perm('calendar.override') then
        raise exception '%', coalesce(v_conflict, v_problem) using errcode = '22023', hint = 'Une dérogation justifiée nécessite la permission calendar.override';
      end if;
      if coalesce(trim(p_override_reason), '') = '' then
        raise exception '% — une dérogation doit être justifiée', coalesce(v_conflict, v_problem) using errcode = '22023';
      end if;
      v_override := true;
    end if;
  end if;

  if p_id is null then
    insert into public.appointments(ref, visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id, organization, reason,
      starts_at, ends_at, duration_minutes, host_agent_id, service_id, notes, expected_visitor, override_reason, created_by)
    values (private.new_ref('RDV'), trim(p_data ->> 'visitor_last_name'), nullif(trim(p_data ->> 'visitor_first_name'), ''),
      nullif(p_data ->> 'visitor_birth_date', '')::date, nullif(p_data ->> 'visitor_discord_id', ''), nullif(trim(p_data ->> 'organization'), ''),
      trim(p_data ->> 'reason'), v_start, v_end, v_dur, v_host, nullif(p_data ->> 'service_id', '')::uuid, nullif(trim(p_data ->> 'notes'), ''),
      coalesce((p_data ->> 'expected_visitor')::boolean, false), case when v_override then p_override_reason end, auth.uid())
    returning * into a;
    insert into public.appointment_history(appointment_id, action, after, reason, actor_id, actor_name)
    values (a.id, 'creation', to_jsonb(a), null, auth.uid(), private.actor_name());
    perform private.notify_host(a, 'Nouveau rendez-vous : ' || a.visitor_last_name || ' le ' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM à HH24:MI'));
  else
    update public.appointments set visitor_last_name = trim(p_data ->> 'visitor_last_name'), visitor_first_name = nullif(trim(p_data ->> 'visitor_first_name'), ''),
      visitor_birth_date = nullif(p_data ->> 'visitor_birth_date', '')::date, visitor_discord_id = nullif(p_data ->> 'visitor_discord_id', ''),
      organization = nullif(trim(p_data ->> 'organization'), ''), reason = trim(p_data ->> 'reason'), starts_at = v_start, duration_minutes = v_dur,
      host_agent_id = v_host, service_id = nullif(p_data ->> 'service_id', '')::uuid, notes = nullif(trim(p_data ->> 'notes'), ''),
      expected_visitor = coalesce((p_data ->> 'expected_visitor')::boolean, false),
      override_reason = case when v_override then p_override_reason else override_reason end
    where id = p_id returning * into a;
    insert into public.appointment_history(appointment_id, action, before, after, reason, actor_id, actor_name)
    values (a.id, case when old.starts_at <> a.starts_at then 'deplacement' else 'modification' end, to_jsonb(old), to_jsonb(a), p_change_reason, auth.uid(), private.actor_name());
    perform private.notify_host(a, case when old.starts_at <> a.starts_at then 'Rendez-vous déplacé : ' else 'Rendez-vous modifié : ' end
      || a.visitor_last_name || ' le ' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM à HH24:MI'));
  end if;
  if v_override then
    insert into public.appointment_history(appointment_id, action, reason, actor_id, actor_name, after)
    values (a.id, 'derogation', p_override_reason, auth.uid(), private.actor_name(), jsonb_build_object('probleme', coalesce(v_conflict, v_problem)));
    perform private.audit('appointment_override', 'appointments', a.id::text, null, jsonb_build_object('probleme', coalesce(v_conflict, v_problem)), 'calendrier', p_override_reason);
  end if;
  perform private.audit(case when p_id is null then 'appointment_create' else 'appointment_update' end, 'appointments', a.id::text,
    case when p_id is not null then to_jsonb(old) end, to_jsonb(a), 'calendrier', p_change_reason);
  return a.id;
end $$;

create or replace function public.appointment_set_status(p_id uuid, p_status text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.appointments; a public.appointments;
begin
  if not (private.has_perm('calendar.write') or exists (select 1 from public.appointments x where x.id = p_id and private.is_my_agent_id(x.host_agent_id))) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  if p_status not in ('prevu', 'confirme', 'annule', 'termine', 'absent') then raise exception 'Statut invalide' using errcode = '22023'; end if;
  if p_status = 'annule' and coalesce(trim(p_reason), '') = '' then raise exception 'Motif d''annulation obligatoire' using errcode = '22023'; end if;
  select * into old from public.appointments where id = p_id for update;
  if old.id is null then raise exception 'Rendez-vous introuvable' using errcode = 'P0002'; end if;
  if old.status = 'annule' then raise exception 'Rendez-vous déjà annulé' using errcode = '22023'; end if;
  update public.appointments set status = p_status where id = p_id returning * into a;
  insert into public.appointment_history(appointment_id, action, before, after, reason, actor_id, actor_name)
  values (p_id, 'statut', jsonb_build_object('status', old.status), jsonb_build_object('status', p_status), p_reason, auth.uid(), private.actor_name());
  perform private.audit('appointment_status', 'appointments', p_id::text, jsonb_build_object('status', old.status), jsonb_build_object('status', p_status), 'calendrier', p_reason);
  if p_status = 'annule' then perform private.notify_host(a, 'Rendez-vous annulé : ' || a.visitor_last_name); end if;
end $$;

-- Créneaux libres d'un agent pour un jour donné (aide à la prise de rendez-vous).
create or replace function public.availability_free_slots(p_agent uuid, p_day date, p_duration int default null)
returns table (starts_at timestamptz, ends_at timestamptz) language plpgsql stable security definer set search_path = '' as $$
declare v_step int; v_dur int;
begin
  if not (private.has_any_perm(array['calendar.read', 'calendar.write']) or private.is_my_agent_id(p_agent)) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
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

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.availability_settings enable row level security;
alter table public.availability_slots enable row level security;
alter table public.availability_exceptions enable row level security;
alter table public.appointments enable row level security;
alter table public.appointment_history enable row level security;
alter table public.expected_visitors enable row level security;
alter table public.expected_visitor_history enable row level security;
revoke all on public.availability_settings, public.availability_slots, public.availability_exceptions, public.appointments,
  public.appointment_history, public.expected_visitors, public.expected_visitor_history from anon, authenticated;
grant select on public.availability_settings, public.availability_slots, public.availability_exceptions, public.appointments,
  public.appointment_history, public.expected_visitors, public.expected_visitor_history to authenticated;

-- Les disponibilités sont visibles des agents approuvés (prise de rendez-vous).
create policy avail_settings_read on public.availability_settings for select to authenticated using (private.is_approved());
create policy avail_slots_read on public.availability_slots for select to authenticated using (private.is_approved());
create policy avail_exc_read on public.availability_exceptions for select to authenticated using (private.is_approved());
create policy appt_staff on public.appointments for select to authenticated using (private.has_any_perm(array['calendar.read', 'calendar.write']));
create policy appt_host on public.appointments for select to authenticated using (private.is_my_agent_id(host_agent_id));
create policy appt_hist_staff on public.appointment_history for select to authenticated using (private.has_any_perm(array['calendar.read', 'calendar.write']));
create policy ev_security on public.expected_visitors for select to authenticated using (private.has_perm('security.visitors'));
create policy ev_hist_security on public.expected_visitor_history for select to authenticated using (private.has_perm('security.visitors'));

grant execute on function public.availability_save(uuid, boolean, int, text, jsonb), public.availability_exception_add(uuid, text, timestamptz, timestamptz, text),
  public.availability_exception_cancel(uuid), public.appointment_save(uuid, jsonb, text, text), public.appointment_set_status(uuid, text, text),
  public.availability_free_slots(uuid, date, int) to authenticated;

alter publication supabase_realtime add table public.appointments, public.expected_visitors;
