-- =============================================================================
-- 0060 — Espace citoyen : finalisation du compte par la carte d'identité (RP).
-- Le citoyen envoie une capture de sa carte d'identité du jeu ; la lecture
-- automatique (dans le navigateur, même moteur que le registre des visiteurs)
-- remplit nom, prénoms, date de naissance, n° du document…
--  * Lecture nette, non retouchée, numéro de document jamais vu : compte
--    finalisé immédiatement (identité vérifiée).
--  * Sinon (champ douteux, information corrigée à la main, numéro déjà utilisé
--    par un autre compte) : vérification par un agent habilité
--    (citizens.identities), capture à l'appui.
-- Une identité vérifiée est exigée pour demander un rendez-vous ; le nom du
-- rendez-vous et la date de naissance du visiteur en sont tirés.
-- Le compte reste « en attente » côté Préfecture : finaliser son compte
-- citoyen ne donne aucun accès agent.
-- =============================================================================

insert into public.permissions(code, category, label, description, sensitive) values
  ('citizens.identities', 'Espace citoyen', 'Vérifier les identités des citoyens',
   'Voir les cartes d''identité envoyées par les citoyens, valider, refuser ou retirer une vérification', true)
on conflict (code) do nothing;
insert into public.user_permissions(user_id, permission_code)
select distinct user_id, 'citizens.identities' from public.user_permissions where permission_code in ('admin.users', 'security.visitors')
on conflict do nothing;

create table public.citizen_identities (
  profile_id uuid primary key references public.profiles(id) on delete cascade,
  last_name text not null check (length(trim(last_name)) between 1 and 80),
  first_name text not null check (length(trim(first_name)) between 1 and 120),
  birth_date date not null check (birth_date between date '1900-01-01' and current_date),
  sex text check (sex is null or sex in ('M', 'F', 'X')),
  nationality text check (nationality is null or length(nationality) <= 60),
  height_cm int check (height_cm is null or height_cm between 50 and 250),
  id_number text not null check (id_number ~ '^[A-Z0-9]{4,30}$'),
  image_path text not null,
  ocr jsonb not null default '{}',
  review_reasons text[] not null default '{}',
  status text not null check (status in ('a_verifier', 'verifie', 'refuse')),
  auto_verified boolean not null default false,
  submitted_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references public.profiles(id),
  decision_note text
);
create unique index citizen_identities_number_idx on public.citizen_identities(id_number) where status = 'verifie';
create index citizen_identities_status_idx on public.citizen_identities(status, submitted_at);

alter table public.citizen_identities enable row level security;
revoke all on public.citizen_identities from anon, authenticated;
grant select on public.citizen_identities to authenticated;
create policy citizen_identity_self on public.citizen_identities for select to authenticated using (profile_id = auth.uid());
create policy citizen_identity_staff on public.citizen_identities for select to authenticated using (private.has_perm('citizens.identities'));

-- Captures : seau privé, un dossier par compte.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('citizen-ids', 'citizen-ids', false, 8388608, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do nothing;
create policy citizen_ids_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'citizen-ids' and name ~ ('^' || auth.uid()::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$'));
create policy citizen_ids_read on storage.objects for select to authenticated
  using (bucket_id = 'citizen-ids' and (name like auth.uid()::text || '/%' or private.has_perm('citizens.identities')));

create or replace function private.has_verified_identity(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.citizen_identities where profile_id = p_user and status = 'verifie')
$$;

-- Met le profil du citoyen aux nom et prénom de sa carte (jamais un compte agent ou entreprise).
create or replace function private.citizen_identity_apply(i public.citizen_identities)
returns void language sql security definer set search_path = '' as $$
  update public.profiles set first_name = initcap(split_part(i.first_name, ',', 1)), last_name = i.last_name,
    rp_name = initcap(split_part(i.first_name, ',', 1)) || ' ' || i.last_name, access_kind = 'citoyen'
  where id = i.profile_id and status = 'pending' and requested_at is null and (access_kind is null or access_kind = 'citoyen')
$$;

-- p_fields : informations retenues ; p_ocr : informations lues automatiquement ; p_doubtful : champs lus avec un doute.
create or replace function public.citizen_identity_submit(p_fields jsonb, p_ocr jsonb, p_doubtful text[], p_image text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid(); v_status text; old public.citizen_identities; i public.citizen_identities;
  v_reasons text[] := '{}'; f text; v_num text := upper(regexp_replace(coalesce(p_fields ->> 'id_number', ''), '[^A-Za-z0-9]', '', 'g'));
  v_birth date; v_height int;
begin
  if v_uid is null then raise exception 'Connectez-vous avec Discord' using errcode = '42501'; end if;
  select status into v_status from public.profiles where id = v_uid;
  if v_status is null or v_status in ('suspended', 'refused', 'revoked') then raise exception 'Votre compte ne permet pas cette démarche' using errcode = '42501'; end if;
  select * into old from public.citizen_identities where profile_id = v_uid for update;
  if old.status = 'verifie' then raise exception 'Votre identité est déjà vérifiée' using errcode = '22023'; end if;
  if p_image is null or p_image !~ ('^' || v_uid::text || '/[0-9a-f-]{36}\.(png|jpg|webp)$')
     or not exists (select 1 from storage.objects where bucket_id = 'citizen-ids' and name = p_image) then
    raise exception 'Capture de la carte introuvable : envoyez-la à nouveau' using errcode = 'P0002';
  end if;
  if coalesce(trim(p_fields ->> 'last_name'), '') = '' or coalesce(trim(p_fields ->> 'first_name'), '') = '' then
    raise exception 'Nom et prénoms obligatoires' using errcode = '22023';
  end if;
  begin v_birth := nullif(p_fields ->> 'birth_date', '')::date; exception when others then v_birth := null; end;
  if v_birth is null or v_birth < date '1900-01-01' or v_birth > current_date then raise exception 'Date de naissance invalide' using errcode = '22023'; end if;
  if v_num !~ '^[A-Z0-9]{4,30}$' then raise exception 'Numéro du document illisible ou invalide' using errcode = '22023'; end if;
  begin v_height := nullif(p_fields ->> 'height_cm', '')::int; exception when others then v_height := null; end;

  -- Contrôles : lecture automatique fiable et non retouchée, numéro inédit.
  foreach f in array array['last_name', 'first_name', 'birth_date', 'id_number'] loop
    if f = any(coalesce(p_doubtful, '{}')) then v_reasons := v_reasons || ('Lecture incertaine : ' || f); end if;
    if upper(trim(coalesce(p_ocr ->> f, ''))) is distinct from upper(trim(case when f = 'id_number' then v_num else coalesce(p_fields ->> f, '') end)) then
      v_reasons := v_reasons || ('Corrigé à la main : ' || f);
    end if;
  end loop;
  if exists (select 1 from public.citizen_identities x where x.id_number = v_num and x.profile_id <> v_uid and x.status <> 'refuse') then
    v_reasons := v_reasons || 'Numéro de document déjà utilisé par un autre compte'::text;
  end if;

  insert into public.citizen_identities(profile_id, last_name, first_name, birth_date, sex, nationality, height_cm, id_number, image_path, ocr, review_reasons,
    status, auto_verified, submitted_at, decided_at, decided_by, decision_note)
  values (v_uid, upper(trim(p_fields ->> 'last_name')), trim(p_fields ->> 'first_name'), v_birth, nullif(upper(trim(p_fields ->> 'sex')), ''),
    nullif(trim(p_fields ->> 'nationality'), ''), case when v_height between 50 and 250 then v_height end, v_num, p_image,
    coalesce(p_ocr, '{}'), v_reasons, case when cardinality(v_reasons) = 0 then 'verifie' else 'a_verifier' end, cardinality(v_reasons) = 0,
    now(), case when cardinality(v_reasons) = 0 then now() end, null, null)
  on conflict (profile_id) do update set last_name = excluded.last_name, first_name = excluded.first_name, birth_date = excluded.birth_date,
    sex = excluded.sex, nationality = excluded.nationality, height_cm = excluded.height_cm, id_number = excluded.id_number, image_path = excluded.image_path,
    ocr = excluded.ocr, review_reasons = excluded.review_reasons, status = excluded.status, auto_verified = excluded.auto_verified,
    submitted_at = now(), decided_at = excluded.decided_at, decided_by = null, decision_note = null
  returning * into i;

  if i.status = 'verifie' then
    perform private.citizen_identity_apply(i);
  else
    perform private.notify_perm('citizens.identities', 'securite', 'Identité citoyenne à vérifier : ' || initcap(split_part(i.first_name, ',', 1)) || ' ' || i.last_name,
      array_to_string(v_reasons, ' · '), '/identites-citoyens?id=' || v_uid, 'normal', 'citizen_identities', v_uid::text);
  end if;
  perform private.audit('citizen_identity_submit', 'citizen_identities', v_uid::text, case when old.profile_id is not null then to_jsonb(old) - 'ocr' end,
    to_jsonb(i) - 'ocr', 'citoyens');
  return i.status;
end $$;

-- Décision d'un agent habilité : verifier | refuser (motif) | retirer (motif, identité déjà vérifiée).
create or replace function public.citizen_identity_decide(p_user uuid, p_decision text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.citizen_identities; i public.citizen_identities;
begin
  perform private.require_perm('citizens.identities');
  select * into old from public.citizen_identities where profile_id = p_user for update;
  if old.profile_id is null then raise exception 'Identité introuvable' using errcode = 'P0002'; end if;
  if p_decision in ('refuser', 'retirer') and coalesce(trim(p_note), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  case p_decision
    when 'verifier' then
      if old.status = 'verifie' then raise exception 'Identité déjà vérifiée' using errcode = '22023'; end if;
      if exists (select 1 from public.citizen_identities x where x.id_number = old.id_number and x.status = 'verifie') then
        raise exception 'Ce numéro de document est déjà vérifié pour un autre compte' using errcode = '22023';
      end if;
      update public.citizen_identities set status = 'verifie', decided_at = now(), decided_by = auth.uid(), decision_note = nullif(trim(p_note), '')
      where profile_id = p_user returning * into i;
      perform private.citizen_identity_apply(i);
    when 'refuser' then
      if old.status <> 'a_verifier' then raise exception 'Seule une identité en attente peut être refusée' using errcode = '22023'; end if;
      update public.citizen_identities set status = 'refuse', decided_at = now(), decided_by = auth.uid(), decision_note = trim(p_note) where profile_id = p_user;
    when 'retirer' then
      if old.status <> 'verifie' then raise exception 'Seule une identité vérifiée peut être retirée' using errcode = '22023'; end if;
      update public.citizen_identities set status = 'refuse', decided_at = now(), decided_by = auth.uid(), decision_note = trim(p_note) where profile_id = p_user;
    else raise exception 'Décision inconnue' using errcode = '22023';
  end case;
  perform private.notify(p_user, 'calendrier',
    case p_decision when 'verifier' then 'Identité vérifiée : votre compte citoyen est finalisé' else 'Identité non validée' end,
    nullif(trim(p_note), ''), '/citoyens/rendez-vous', 'high', 'citizen_identities', p_user::text);
  perform private.audit('citizen_identity_' || p_decision, 'citizen_identities', p_user::text, to_jsonb(old) - 'ocr', null, 'citoyens', p_note);
end $$;

-- -----------------------------------------------------------------------------
-- Rendez-vous : identité vérifiée obligatoire, nom et date de naissance tirés de la carte.
-- -----------------------------------------------------------------------------
drop function public.citizen_appointment_request(uuid, timestamptz, text, text, text);
create or replace function public.citizen_appointment_request(p_agent uuid, p_start timestamptz, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := auth.uid(); v_status text; v_dur int; v_id uuid; v_problem text; i public.citizen_identities; v_first text;
begin
  if v_uid is null then raise exception 'Connectez-vous avec Discord pour demander un rendez-vous' using errcode = '42501'; end if;
  select status into v_status from public.profiles where id = v_uid;
  if v_status is null or v_status in ('suspended', 'refused', 'revoked') then raise exception 'Votre compte ne permet pas de demander un rendez-vous' using errcode = '42501'; end if;
  select * into i from public.citizen_identities where profile_id = v_uid and status = 'verifie';
  if i.profile_id is null then raise exception 'Finalisez votre compte (carte d''identité vérifiée) avant de demander un rendez-vous' using errcode = '42501'; end if;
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
  v_first := initcap(trim(split_part(i.first_name, ',', 1)));
  insert into public.citizen_appointments(ref, citizen_id, citizen_last_name, citizen_first_name, agent_id, reason, requested_start, duration_minutes)
  values (private.new_ref('RC'), v_uid, i.last_name, v_first, p_agent, trim(p_reason), p_start, coalesce(v_dur, 30))
  returning id into v_id;
  perform private.citizen_appt_log(v_id, 'demande');
  perform private.notify(private.agent_profile(p_agent), 'calendrier', 'Demande de rendez-vous citoyen : ' || v_first || ' ' || i.last_name,
    private.paris_dt(p_start) || ' — ' || trim(p_reason), '/rendez-vous-citoyens?id=' || v_id, 'high', 'citizen_appointments', v_id::text);
  return v_id;
end $$;

-- Rendez-vous du calendrier : date de naissance issue de la carte vérifiée.
create or replace function private.citizen_appt_book(p_id uuid, p_start timestamptz)
returns uuid language plpgsql security definer set search_path = '' as $$
declare c public.citizen_appointments; a public.appointments; v_conflict text; v_discord text; v_birth date;
begin
  select * into c from public.citizen_appointments where id = p_id;
  if p_start <= now() then raise exception 'Ce créneau est déjà passé' using errcode = '22023'; end if;
  v_conflict := private.appointment_conflict(c.agent_id, p_start, p_start + make_interval(mins => c.duration_minutes), null);
  if v_conflict is not null then raise exception 'Ce créneau n''est plus libre : %', v_conflict using errcode = '22023'; end if;
  select discord_id into v_discord from public.profiles where id = c.citizen_id;
  select birth_date into v_birth from public.citizen_identities where profile_id = c.citizen_id and status = 'verifie';
  insert into public.appointments(ref, visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id, reason, starts_at, ends_at, duration_minutes,
    host_agent_id, service_id, notes, expected_visitor, created_by)
  select private.new_ref('RDV'), c.citizen_last_name, c.citizen_first_name, v_birth, case when v_discord ~ '^[0-9]{5,25}$' then v_discord end, c.reason,
    p_start, p_start + make_interval(mins => c.duration_minutes), c.duration_minutes, c.agent_id, ag.service_id,
    'Demande citoyenne ' || c.ref, true, auth.uid()
  from public.agents ag where ag.id = c.agent_id
  returning * into a;
  insert into public.appointment_history(appointment_id, action, after, reason, actor_id, actor_name)
  values (a.id, 'creation', to_jsonb(a), 'Demande citoyenne ' || c.ref, auth.uid(), private.actor_name());
  update public.citizen_appointments set status = 'accepte', appointment_id = a.id, scheduled_start = p_start where id = p_id;
  return a.id;
end $$;

-- Boîte de l'agent : identité du demandeur.
drop function public.citizen_appointments_inbox();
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
  where private.is_my_agent_id(c.agent_id) or private.has_any_perm(array['calendar.read', 'calendar.write'])
  order by (c.status = 'en_attente') desc, c.created_at desc
  limit 300
$$;

-- Liste des identités pour les agents habilités (avec le compte Discord).
create or replace function public.citizen_identities_list()
returns table (profile_id uuid, discord_username text, discord_id text, last_name text, first_name text, birth_date date, sex text, nationality text,
  height_cm int, id_number text, image_path text, ocr jsonb, review_reasons text[], status text, auto_verified boolean, submitted_at timestamptz,
  decided_at timestamptz, decided_by_name text, decision_note text, requests int)
language sql stable security definer set search_path = '' as $$
  select i.profile_id, p.discord_username, p.discord_id, i.last_name, i.first_name, i.birth_date, i.sex, i.nationality, i.height_cm, i.id_number,
    i.image_path, i.ocr, i.review_reasons, i.status, i.auto_verified, i.submitted_at, i.decided_at, d.rp_name, i.decision_note,
    (select count(*)::int from public.citizen_appointments c where c.citizen_id = i.profile_id)
  from public.citizen_identities i join public.profiles p on p.id = i.profile_id left join public.profiles d on d.id = i.decided_by
  where private.has_perm('citizens.identities')
  order by (i.status = 'a_verifier') desc, i.submitted_at desc
  limit 500
$$;

revoke all on function public.citizen_identity_submit(jsonb, jsonb, text[], text), public.citizen_identity_decide(uuid, text, text),
  public.citizen_appointment_request(uuid, timestamptz, text), public.citizen_appointments_inbox(), public.citizen_identities_list() from public;
grant execute on function public.citizen_identity_submit(jsonb, jsonb, text[], text), public.citizen_identity_decide(uuid, text, text),
  public.citizen_appointment_request(uuid, timestamptz, text), public.citizen_appointments_inbox(), public.citizen_identities_list() to authenticated;
