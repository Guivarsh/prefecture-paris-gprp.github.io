-- =============================================================================
-- 0006 — Ressources humaines : fiches agents et historique des modifications.
--
-- * Une fiche agent est créée par les RH (permission rh.write) avec l'identité,
--   les coordonnées et l'identifiant Discord stable de l'agent.
-- * La fiche est liée automatiquement au compte Discord correspondant, dès la
--   création si le compte existe, sinon à la première connexion.
-- * Si la personne qui crée la fiche possède aussi admin.users, elle peut
--   autoriser l'accès immédiatement : le compte est alors approuvé (sans passer
--   par la file « en attente »), ce qui est tracé dans access_events.
-- * Aucune modification n'écrase l'historique : chaque changement est conservé
--   (valeurs avant/après, auteur, date, motif).
-- =============================================================================

-- Référentiels initiaux : grades de la sauvegarde (config.payes.grades, rang =
-- taux horaire d'origine) et services de la sauvegarde + du cahier des charges.
insert into public.grades(name, rank) values
  ('Préfet de région', 5000), ('Préfet', 4950), ('Préfet délégué', 4850), ('Sous-préfet', 4700),
  ('Directeur de cabinet', 4500), ('Directeur des finances publiques', 4200),
  ('Secrétaire général de la zone de défense et de sécurité de Paris', 4000), ('Chef de cabinet', 4000),
  ('Directeur adjoint des finances publiques', 4000), ('Inspecteur des finances publiques', 3800),
  ('Responsable service de la protection', 3750), ('Chargé de mission', 3700), ('Délégué territorial', 3650),
  ('Responsable adjoint service de la protection', 3600), ('Agent service de la protection', 3300),
  ('Agent administratif', 3300)
on conflict (name) do nothing;

insert into public.services(code, name, sort_order) values
  ('direction', 'Direction', 10), ('direction-adjointe', 'Direction adjointe', 20),
  ('cabinet-du-prefet', 'Cabinet du Préfet', 30), ('secretariat-general', 'Secrétariat Général', 40),
  ('prefecture-de-region', 'Préfecture de Région', 50), ('ressources-humaines', 'Ressources humaines', 60),
  ('finances-publiques', 'Finances Publiques', 70), ('juridique', 'Juridique', 80),
  ('sdlp', 'SDLP', 90), ('securite', 'Sécurité', 100), ('accueil', 'Accueil', 110)
on conflict do nothing;

create sequence public.agent_number_seq;

create table public.agents (
  id uuid primary key default gen_random_uuid(),
  matricule text not null unique default ('AG-' || lpad(nextval('public.agent_number_seq')::text, 6, '0')),
  legacy_id text unique,
  discord_id text not null unique check (discord_id ~ '^[0-9]{5,25}$'),
  profile_id uuid unique references public.profiles(id) on delete set null,
  last_name text not null check (length(trim(last_name)) between 1 and 80),
  first_name text not null check (length(trim(first_name)) between 1 and 80),
  birth_date date check (birth_date between date '1900-01-01' and current_date),
  phone text check (phone is null or phone ~ '^\+?[0-9 .-]{6,20}$'),
  address text check (address is null or length(address) <= 300),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  grade_id uuid references public.grades(id),
  service_id uuid references public.services(id),
  position text,
  superior_id uuid references public.agents(id),
  arrival_date date,
  start_date date,
  departure_date date,
  departure_reason text,
  access_granted boolean not null default false,
  notes text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (superior_id is null or superior_id <> id),
  check (departure_date is null or arrival_date is null or departure_date >= arrival_date)
);
create index agents_grade_idx on public.agents(grade_id);
create index agents_service_idx on public.agents(service_id);
create trigger agents_touch before update on public.agents for each row execute function private.touch_updated_at();
create trigger agents_nodelete before delete on public.agents for each row execute function private.forbid_delete();

-- Historique des modifications de la fiche (jamais supprimé).
create table public.agent_history (
  id bigint generated always as identity primary key,
  agent_id uuid not null references public.agents(id),
  action text not null check (action in ('creation', 'modification', 'depart', 'retour', 'liaison_compte')),
  changes jsonb not null default '{}'::jsonb,
  reason text,
  actor_id uuid references public.profiles(id),
  actor_name text,
  at timestamptz not null default now()
);
create index agent_history_agent_idx on public.agent_history(agent_id, at desc);
create trigger agent_history_nodelete before delete on public.agent_history for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Liaison fiche ↔ compte (grade, service et nom RP repris sur le profil)
-- -----------------------------------------------------------------------------
create or replace function private.link_agent(p_agent uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare a public.agents; p public.profiles;
begin
  select * into a from public.agents where id = p_agent;
  select * into p from public.profiles where discord_id = a.discord_id;
  if p.id is null then return; end if;
  if a.profile_id is distinct from p.id then
    update public.agents set profile_id = p.id where id = a.id;
    insert into public.agent_history(agent_id, action, changes, reason)
    values (a.id, 'liaison_compte', jsonb_build_object('profile_id', p.id), 'Compte Discord lié à la fiche');
  end if;
  update public.profiles set rp_name = a.first_name || ' ' || upper(a.last_name), grade_id = a.grade_id, service_id = a.service_id
  where id = p.id;
  -- Accès autorisé par un administrateur lors de l'enregistrement de la fiche.
  if a.access_granted and a.departure_date is null and p.status = 'pending' then
    update public.profiles set status = 'approved', approved_at = now(), approved_by = a.created_by where id = p.id;
    insert into public.access_events(user_id, action, from_status, to_status, reason, actor_id)
    values (p.id, 'status_changed', 'pending', 'approved', 'Accès autorisé lors de l''enregistrement RH (' || a.matricule || ')', a.created_by);
    perform private.notify(p.id, 'compte', 'Votre accès a été approuvé', null, '/', 'high');
  end if;
end $$;

create or replace function private.link_agent_on_signup()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare v uuid;
begin
  select a.id into v from public.agents a join public.profiles p on p.discord_id = a.discord_id where p.id = new.id;
  if v is not null then perform private.link_agent(v); end if;
  return new;
end $$;
-- Nom choisi pour s'exécuter après on_auth_user_created (ordre alphabétique).
create trigger on_auth_user_link_agent after insert on auth.users
  for each row execute function private.link_agent_on_signup();

-- Lecture des données RH : RH, ou l'agent pour sa propre fiche.
create or replace function private.is_my_agent(p_discord text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.profiles where id = auth.uid() and discord_id = p_discord and status = 'approved')
$$;

-- -----------------------------------------------------------------------------
-- RPC
-- -----------------------------------------------------------------------------
-- p_data : { last_name, first_name, birth_date, phone, address, email, discord_id,
--            grade_id, service_id, position, superior_id, arrival_date, start_date, notes }
create or replace function public.rh_agent_save(p_id uuid, p_data jsonb, p_grant_access boolean default false, p_reason text default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  v_id uuid; v_before jsonb; v_after jsonb; v_changes jsonb := '{}'::jsonb; k text;
  v_actor text := (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid());
  v_keys text[] := array['last_name', 'first_name', 'birth_date', 'phone', 'address', 'email', 'discord_id', 'grade_id',
                         'service_id', 'position', 'superior_id', 'arrival_date', 'start_date', 'notes'];
begin
  perform private.require_perm('rh.write');
  if coalesce(p_grant_access, false) and not private.has_perm('admin.users') then
    raise exception 'Autoriser l''accès nécessite la permission admin.users' using errcode = '42501';
  end if;
  if coalesce(p_data ->> 'discord_id', '') !~ '^[0-9]{5,25}$' then
    raise exception 'Identifiant Discord invalide : identifiant numérique attendu (Discord → Copier l''identifiant), pas un pseudonyme'
      using errcode = '22023';
  end if;
  if coalesce(trim(p_data ->> 'last_name'), '') = '' or coalesce(trim(p_data ->> 'first_name'), '') = '' then
    raise exception 'Nom et prénom obligatoires' using errcode = '22023';
  end if;

  if p_id is null then
    if exists (select 1 from public.agents where discord_id = p_data ->> 'discord_id') then
      raise exception 'Une fiche existe déjà pour cet identifiant Discord' using errcode = '23505';
    end if;
    insert into public.agents(discord_id, last_name, first_name, birth_date, phone, address, email, grade_id, service_id,
      position, superior_id, arrival_date, start_date, notes, access_granted, created_by)
    values (p_data ->> 'discord_id', trim(p_data ->> 'last_name'), trim(p_data ->> 'first_name'),
      nullif(p_data ->> 'birth_date', '')::date, nullif(trim(p_data ->> 'phone'), ''), nullif(trim(p_data ->> 'address'), ''),
      nullif(lower(trim(p_data ->> 'email')), ''), nullif(p_data ->> 'grade_id', '')::uuid, nullif(p_data ->> 'service_id', '')::uuid,
      nullif(trim(p_data ->> 'position'), ''), nullif(p_data ->> 'superior_id', '')::uuid,
      coalesce(nullif(p_data ->> 'arrival_date', '')::date, current_date), nullif(p_data ->> 'start_date', '')::date,
      nullif(trim(p_data ->> 'notes'), ''), coalesce(p_grant_access, false), auth.uid())
    returning id into v_id;
    select to_jsonb(a) - array['created_at', 'updated_at'] into v_after from public.agents a where id = v_id;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_id, 'creation', v_after, coalesce(p_reason, 'Création de la fiche'), auth.uid(), v_actor);
    perform private.audit('agent_create', 'agents', v_id::text, null, v_after, 'rh', p_reason);
  else
    select to_jsonb(a) into v_before from public.agents a where id = p_id for update;
    if v_before is null then raise exception 'Fiche introuvable' using errcode = 'P0002'; end if;
    if (v_before ->> 'discord_id') <> (p_data ->> 'discord_id') and (v_before ->> 'profile_id') is not null then
      raise exception 'L''identifiant Discord d''une fiche liée à un compte ne peut pas être modifié' using errcode = '22023';
    end if;
    if coalesce(trim(p_reason), '') = '' then raise exception 'Un motif est obligatoire pour modifier une fiche' using errcode = '22023'; end if;
    update public.agents set discord_id = p_data ->> 'discord_id', last_name = trim(p_data ->> 'last_name'),
      first_name = trim(p_data ->> 'first_name'), birth_date = nullif(p_data ->> 'birth_date', '')::date,
      phone = nullif(trim(p_data ->> 'phone'), ''), address = nullif(trim(p_data ->> 'address'), ''),
      email = nullif(lower(trim(p_data ->> 'email')), ''), grade_id = nullif(p_data ->> 'grade_id', '')::uuid,
      service_id = nullif(p_data ->> 'service_id', '')::uuid, position = nullif(trim(p_data ->> 'position'), ''),
      superior_id = nullif(p_data ->> 'superior_id', '')::uuid, arrival_date = nullif(p_data ->> 'arrival_date', '')::date,
      start_date = nullif(p_data ->> 'start_date', '')::date, notes = nullif(trim(p_data ->> 'notes'), ''),
      access_granted = access_granted or coalesce(p_grant_access, false)
    where id = p_id;
    v_id := p_id;
    select to_jsonb(a) into v_after from public.agents a where id = v_id;
    foreach k in array v_keys || array['access_granted'] loop
      if (v_before -> k) is distinct from (v_after -> k) then
        v_changes := v_changes || jsonb_build_object(k, jsonb_build_object('avant', v_before -> k, 'apres', v_after -> k));
      end if;
    end loop;
    if v_changes = '{}'::jsonb then return v_id; end if;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_id, 'modification', v_changes, p_reason, auth.uid(), v_actor);
    perform private.audit('agent_update', 'agents', v_id::text, v_before, v_after, 'rh', p_reason);
  end if;

  perform private.link_agent(v_id);
  return v_id;
end $$;

create or replace function public.rh_agent_departure(p_id uuid, p_date date, p_reason text, p_revoke_access boolean default true)
returns void language plpgsql security definer
set search_path = '' as $$
declare a public.agents; v_actor text := (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid());
begin
  perform private.require_perm('rh.write');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de départ obligatoire' using errcode = '22023'; end if;
  select * into a from public.agents where id = p_id for update;
  if a.id is null then raise exception 'Fiche introuvable' using errcode = 'P0002'; end if;
  if a.departure_date is not null then raise exception 'Départ déjà enregistré' using errcode = '22023'; end if;
  update public.agents set departure_date = coalesce(p_date, current_date), departure_reason = p_reason where id = p_id;
  insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
  values (p_id, 'depart', jsonb_build_object('departure_date', coalesce(p_date, current_date)), p_reason, auth.uid(), v_actor);
  perform private.audit('agent_departure', 'agents', p_id::text, null, jsonb_build_object('date', p_date), 'rh', p_reason);
  -- Révocation de l'accès à l'application : effectuée si l'auteur a admin.users,
  -- sinon les administrateurs sont prévenus (le départ RH reste enregistré).
  if p_revoke_access and a.profile_id is not null and a.profile_id <> auth.uid()
     and exists (select 1 from public.profiles where id = a.profile_id and status = 'approved') then
    if private.has_perm('admin.users') then
      perform public.admin_set_account_status(a.profile_id, 'revoked', 'Départ : ' || p_reason);
    else
      perform private.notify_perm('admin.users', 'compte', 'Départ de ' || a.first_name || ' ' || upper(a.last_name)
        || ' : accès à révoquer', p_reason, '/admin/comptes/' || a.profile_id, 'high', 'profiles', a.profile_id::text,
        'depart-' || a.id);
    end if;
  end if;
end $$;

create or replace function public.rh_agent_return(p_id uuid, p_date date, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_actor text := (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid());
begin
  perform private.require_perm('rh.write');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.agents set departure_date = null, departure_reason = null, arrival_date = coalesce(p_date, current_date)
  where id = p_id and departure_date is not null;
  if not found then raise exception 'Fiche introuvable ou agent en poste' using errcode = 'P0002'; end if;
  insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
  values (p_id, 'retour', jsonb_build_object('arrival_date', coalesce(p_date, current_date)), p_reason, auth.uid(), v_actor);
  perform private.audit('agent_return', 'agents', p_id::text, null, null, 'rh', p_reason);
end $$;

-- Annuaire interne (sans coordonnées personnelles), pour tout agent approuvé.
create or replace function public.agent_directory()
returns table (id uuid, matricule text, full_name text, grade_id uuid, service_id uuid, poste text, active boolean)
language sql stable security definer
set search_path = '' as $$
  select a.id, a.matricule, a.first_name || ' ' || upper(a.last_name), a.grade_id, a.service_id, a.position, a.departure_date is null
  from public.agents a where private.is_approved()
  order by a.last_name, a.first_name
$$;

-- -----------------------------------------------------------------------------
-- RLS : coordonnées personnelles visibles des RH et de l'agent lui-même.
-- -----------------------------------------------------------------------------
alter table public.agents enable row level security;
alter table public.agent_history enable row level security;
revoke all on public.agents, public.agent_history from anon, authenticated;
revoke all on sequence public.agent_number_seq from anon, authenticated;
grant select on public.agents, public.agent_history to authenticated;

create policy agents_rh on public.agents for select to authenticated using (private.has_perm('rh.read'));
create policy agents_self on public.agents for select to authenticated using (private.is_my_agent(discord_id));
create policy agent_history_rh on public.agent_history for select to authenticated using (private.has_perm('rh.read'));
create policy agent_history_self on public.agent_history for select to authenticated
  using (exists (select 1 from public.agents a where a.id = agent_id and private.is_my_agent(a.discord_id)));

grant execute on function public.rh_agent_save(uuid, jsonb, boolean, text), public.rh_agent_departure(uuid, date, text, boolean),
  public.rh_agent_return(uuid, date, text), public.agent_directory() to authenticated;

-- Le premier administrateur reçoit aussi les droits RH pour pouvoir enregistrer le personnel.
create or replace function private.grant_bootstrap_rh()
returns void language sql security definer
set search_path = '' as $$
  insert into public.user_permissions(user_id, permission_code)
  select p.id, perm from public.profiles p join private.bootstrap_admins b on b.discord_id = p.discord_id
  cross join unnest(array['rh.read', 'rh.write']) perm
  where p.status = 'approved'
  on conflict do nothing
$$;
select private.grant_bootstrap_rh();

-- Également à la première connexion d'un administrateur initial (déclencheur
-- exécuté après on_auth_user_created, ordre alphabétique).
create or replace function private.grant_bootstrap_rh_trigger()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  perform private.grant_bootstrap_rh();
  return new;
end $$;
create trigger on_auth_user_grant_rh after insert on auth.users
  for each row execute function private.grant_bootstrap_rh_trigger();
