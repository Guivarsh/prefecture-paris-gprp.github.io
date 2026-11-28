-- =============================================================================
-- 0001 — Socle : comptes, statuts d'accès, grades, services, permissions,
-- audit, notifications internes, paramètres versionnés.
--
-- Principes :
--  * RLS activée sur toutes les tables exposées.
--  * Le rôle `authenticated` n'a AUCUN droit d'écriture direct sur les tables
--    sensibles : les mutations passent par des fonctions SECURITY DEFINER qui
--    vérifient l'identité (auth.uid()), le statut du compte et la permission.
--  * Les fonctions internes vivent dans le schéma `private`, non exposé par
--    l'API REST de Supabase.
-- =============================================================================

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- Types
-- -----------------------------------------------------------------------------
create type public.account_status as enum ('pending', 'approved', 'suspended', 'refused', 'revoked');

-- -----------------------------------------------------------------------------
-- Services et grades (configurables)
-- -----------------------------------------------------------------------------
create table public.services (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9_-]{2,40}$'),
  name text not null unique check (length(name) between 2 and 120),
  description text,
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table public.grades (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(name) between 2 and 160),
  service_id uuid references public.services(id) on delete set null,
  rank int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Permissions granulaires (catalogue figé par migration, attribution libre)
-- -----------------------------------------------------------------------------
create table public.permissions (
  code text primary key check (code ~ '^[a-z]+(\.[a-z_]+)+$'),
  category text not null,
  label text not null,
  description text,
  sensitive boolean not null default false
);

-- -----------------------------------------------------------------------------
-- Profils utilisateurs (1-1 avec auth.users)
-- L'identité de référence est l'identifiant Discord stable (snowflake), jamais
-- le pseudonyme.
-- -----------------------------------------------------------------------------
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  discord_id text unique check (discord_id ~ '^[0-9]{5,25}$'),
  discord_username text,
  avatar_url text,
  rp_name text check (rp_name is null or length(rp_name) between 2 and 120),
  status public.account_status not null default 'pending',
  grade_id uuid references public.grades(id) on delete set null,
  service_id uuid references public.services(id) on delete set null,
  approved_at timestamptz,
  approved_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index profiles_status_idx on public.profiles(status);

create table public.user_permissions (
  user_id uuid not null references public.profiles(id) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  primary key (user_id, permission_code)
);
create index user_permissions_code_idx on public.user_permissions(permission_code);

-- Historique des changements d'accès (jamais supprimé)
create table public.access_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (action in (
    'account_created', 'status_changed', 'assignment_changed',
    'permission_granted', 'permission_revoked')),
  from_status public.account_status,
  to_status public.account_status,
  details jsonb not null default '{}'::jsonb,
  reason text,
  actor_id uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index access_events_user_idx on public.access_events(user_id, created_at desc);

-- Comptes Discord pré-autorisés comme administrateurs initiaux (amorçage).
-- Rempli par l'opérateur via l'éditeur SQL Supabase ; non exposé à l'API.
create table private.bootstrap_admins (
  discord_id text primary key check (discord_id ~ '^[0-9]{5,25}$'),
  note text
);

-- -----------------------------------------------------------------------------
-- Journal d'audit central — écrit uniquement côté serveur
-- -----------------------------------------------------------------------------
create table public.audit_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  actor_id uuid,
  actor_discord_id text,
  action text not null,
  entity text not null,
  entity_id text,
  before jsonb,
  after jsonb,
  module text,
  reason text,
  result text not null default 'success'
);
create index audit_log_entity_idx on public.audit_log(entity, entity_id);
create index audit_log_at_idx on public.audit_log(at desc);
create index audit_log_actor_idx on public.audit_log(actor_id);

-- -----------------------------------------------------------------------------
-- Notifications internes
-- -----------------------------------------------------------------------------
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  title text not null,
  body text,
  link text check (link is null or link ~ '^/'),
  entity text,
  entity_id text,
  dedupe_key text,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user_idx on public.notifications(user_id, read_at, created_at desc);

create table public.notification_preferences (
  user_id uuid not null references public.profiles(id) on delete cascade,
  category text not null,
  in_app boolean not null default true,
  primary key (user_id, category)
);

-- -----------------------------------------------------------------------------
-- Paramètres généraux versionnés (clé → valeur JSON). Chaque modification crée
-- une nouvelle version ; l'ancienne reste consultable.
-- -----------------------------------------------------------------------------
create table public.settings_versions (
  id bigint generated always as identity primary key,
  key text not null check (key ~ '^[a-z_.]+$'),
  version int not null,
  value jsonb not null,
  reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (key, version)
);
create view public.settings_current with (security_invoker = true) as
  select distinct on (key) key, version, value, created_by, created_at
  from public.settings_versions order by key, version desc;

-- =============================================================================
-- Fonctions internes
-- =============================================================================
create or replace function private.current_status()
returns public.account_status language sql stable security definer
set search_path = '' as $$
  select status from public.profiles where id = auth.uid()
$$;

create or replace function private.is_approved()
returns boolean language sql stable security definer
set search_path = '' as $$
  select coalesce((select status = 'approved' from public.profiles where id = auth.uid()), false)
$$;

-- Vrai si l'utilisateur courant est approuvé ET possède la permission.
create or replace function private.has_perm(p_code text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.user_permissions up
    join public.profiles p on p.id = up.user_id
    where up.user_id = auth.uid() and p.status = 'approved' and up.permission_code = p_code
  )
$$;

create or replace function private.has_any_perm(p_codes text[])
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.user_permissions up
    join public.profiles p on p.id = up.user_id
    where up.user_id = auth.uid() and p.status = 'approved' and up.permission_code = any(p_codes)
  )
$$;

-- Lève une erreur explicite si la permission manque (utilisé dans les RPC).
create or replace function private.require_perm(p_code text)
returns void language plpgsql stable security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;
  if not private.has_perm(p_code) then
    raise exception 'Permission refusée : %', p_code using errcode = '42501';
  end if;
end $$;

create or replace function private.require_approved()
returns void language plpgsql stable security definer
set search_path = '' as $$
begin
  if auth.uid() is null then
    raise exception 'Authentification requise' using errcode = '28000';
  end if;
  if not private.is_approved() then
    raise exception 'Compte non approuvé' using errcode = '42501';
  end if;
end $$;

-- Écriture d'audit (SECURITY DEFINER : contourne l'absence de droit INSERT).
create or replace function private.audit(
  p_action text, p_entity text, p_entity_id text,
  p_before jsonb default null, p_after jsonb default null,
  p_module text default null, p_reason text default null, p_result text default 'success')
returns void language plpgsql security definer
set search_path = '' as $$
begin
  insert into public.audit_log(actor_id, actor_discord_id, action, entity, entity_id, before, after, module, reason, result)
  values (auth.uid(), (select discord_id from public.profiles where id = auth.uid()),
          p_action, p_entity, p_entity_id, p_before, p_after, p_module, p_reason, p_result);
end $$;

-- Trigger générique d'audit pour les tables sensibles.
create or replace function private.audit_trigger()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare
  v_id text;
begin
  v_id := coalesce(
    case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end ->> 'id',
    case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end ->> 'key');
  perform private.audit(
    lower(tg_op), tg_table_name, v_id,
    case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end,
    case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end,
    tg_argv[0], nullif(current_setting('app.audit_reason', true), ''));
  return null;
end $$;

-- Interdit la suppression des historiques (RH, fiscaux, contrats, audits…).
create or replace function private.forbid_delete()
returns trigger language plpgsql as $$
begin
  raise exception 'Suppression interdite sur % : les historiques sont conservés', tg_table_name using errcode = '42501';
end $$;

-- Référence lisible aléatoire (ex. CT-5UXV4N). Alphabet sans caractères ambigus.
create or replace function private.new_ref(p_prefix text)
returns text language sql volatile as $$
  select p_prefix || '-' || string_agg(substr('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 1 + floor(random() * 32)::int, 1), '')
  from generate_series(1, 6)
$$;

create or replace function private.touch_updated_at()
returns trigger language plpgsql as $$
begin new.updated_at := now(); return new; end $$;

-- Notification interne (respecte les préférences ; idempotente via dedupe_key).
create or replace function private.notify(
  p_user uuid, p_category text, p_title text, p_body text default null,
  p_link text default null, p_priority text default 'normal',
  p_entity text default null, p_entity_id text default null, p_dedupe text default null)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if exists (select 1 from public.notification_preferences
             where user_id = p_user and category = p_category and not in_app) then
    return;
  end if;
  insert into public.notifications(user_id, category, title, body, link, priority, entity, entity_id, dedupe_key)
  values (p_user, p_category, p_title, p_body, p_link, p_priority, p_entity, p_entity_id, p_dedupe)
  on conflict (user_id, dedupe_key) do nothing;
end $$;

-- Notifie tous les comptes approuvés possédant une permission donnée.
create or replace function private.notify_perm(
  p_perm text, p_category text, p_title text, p_body text default null,
  p_link text default null, p_priority text default 'normal',
  p_entity text default null, p_entity_id text default null, p_dedupe text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare r record;
begin
  for r in select up.user_id from public.user_permissions up
           join public.profiles p on p.id = up.user_id
           where up.permission_code = p_perm and p.status = 'approved'
  loop
    perform private.notify(r.user_id, p_category, p_title, p_body, p_link, p_priority,
                           p_entity, p_entity_id, p_dedupe);
  end loop;
end $$;

create or replace function private.setting(p_key text)
returns jsonb language sql stable security definer
set search_path = '' as $$
  select value from public.settings_versions where key = p_key order by version desc limit 1
$$;

-- =============================================================================
-- Création automatique du profil à la première connexion Discord
-- =============================================================================
create or replace function private.handle_new_user()
returns trigger language plpgsql security definer
set search_path = '' as $$
declare
  v_discord text;
  v_is_admin boolean;
begin
  v_discord := coalesce(new.raw_user_meta_data ->> 'provider_id', new.raw_user_meta_data ->> 'sub');
  if v_discord is not null and v_discord !~ '^[0-9]{5,25}$' then
    v_discord := null;
  end if;

  insert into public.profiles(id, discord_id, discord_username, avatar_url, status)
  values (new.id, v_discord,
          coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
          new.raw_user_meta_data ->> 'avatar_url', 'pending');

  insert into public.access_events(user_id, action, to_status, details)
  values (new.id, 'account_created', 'pending', jsonb_build_object('discord_id', v_discord));

  -- Amorçage : un identifiant Discord listé dans private.bootstrap_admins est
  -- approuvé avec les permissions d'administration.
  select exists (select 1 from private.bootstrap_admins where discord_id = v_discord) into v_is_admin;
  if v_is_admin then
    update public.profiles set status = 'approved', approved_at = now() where id = new.id;
    insert into public.user_permissions(user_id, permission_code)
      select new.id, code from public.permissions
      where code in ('admin.users', 'admin.permissions', 'admin.settings', 'audit.read');
    insert into public.access_events(user_id, action, from_status, to_status, reason)
    values (new.id, 'status_changed', 'pending', 'approved', 'Administrateur initial (amorçage)');
  end if;
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();

-- Mise à jour du pseudonyme/avatar Discord (qui peuvent changer) sans jamais
-- toucher à l'identifiant stable.
create or replace function private.handle_user_updated()
returns trigger language plpgsql security definer
set search_path = '' as $$
begin
  update public.profiles set
    discord_username = coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', discord_username),
    avatar_url = coalesce(new.raw_user_meta_data ->> 'avatar_url', avatar_url)
  where id = new.id;
  return new;
end $$;

create trigger on_auth_user_updated after update of raw_user_meta_data on auth.users
  for each row execute function private.handle_user_updated();

create trigger profiles_touch before update on public.profiles
  for each row execute function private.touch_updated_at();

-- =============================================================================
-- RPC d'administration des comptes
-- =============================================================================
create or replace function public.admin_set_account_status(
  p_user uuid, p_status public.account_status, p_reason text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare
  v_old public.account_status;
  v_discord text;
begin
  perform private.require_perm('admin.users');
  if p_user = auth.uid() then
    raise exception 'Vous ne pouvez pas modifier le statut de votre propre compte' using errcode = '42501';
  end if;
  select status, discord_id into v_old, v_discord from public.profiles where id = p_user for update;
  if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if v_old = p_status then return; end if;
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

  insert into public.access_events(user_id, action, from_status, to_status, reason, actor_id)
  values (p_user, 'status_changed', v_old, p_status, p_reason, auth.uid());
  perform private.audit('account_status', 'profiles', p_user::text,
    jsonb_build_object('status', v_old), jsonb_build_object('status', p_status), 'admin', p_reason);

  if p_status = 'approved' then
    perform private.notify(p_user, 'compte', 'Votre accès a été approuvé', null, '/', 'high');
  end if;
end $$;

create or replace function public.admin_set_assignment(
  p_user uuid, p_rp_name text, p_grade uuid, p_service uuid, p_reason text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_before jsonb;
begin
  perform private.require_perm('admin.users');
  select jsonb_build_object('rp_name', rp_name, 'grade_id', grade_id, 'service_id', service_id)
    into v_before from public.profiles where id = p_user for update;
  if v_before is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_rp_name is not null and length(trim(p_rp_name)) < 2 then
    raise exception 'Nom RP invalide' using errcode = '22023';
  end if;

  update public.profiles set rp_name = nullif(trim(p_rp_name), ''), grade_id = p_grade, service_id = p_service
  where id = p_user;

  insert into public.access_events(user_id, action, details, reason, actor_id)
  values (p_user, 'assignment_changed',
          jsonb_build_object('before', v_before, 'after',
            jsonb_build_object('rp_name', p_rp_name, 'grade_id', p_grade, 'service_id', p_service)),
          p_reason, auth.uid());
  perform private.audit('assignment', 'profiles', p_user::text, v_before,
    jsonb_build_object('rp_name', p_rp_name, 'grade_id', p_grade, 'service_id', p_service), 'admin', p_reason);
end $$;

create or replace function public.admin_set_permission(
  p_user uuid, p_permission text, p_granted boolean, p_reason text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_had boolean;
begin
  perform private.require_perm('admin.permissions');
  if not exists (select 1 from public.permissions where code = p_permission) then
    raise exception 'Permission inconnue : %', p_permission using errcode = '22023';
  end if;
  select exists (select 1 from public.user_permissions where user_id = p_user and permission_code = p_permission)
    into v_had;
  if v_had = p_granted then return; end if;

  if p_granted then
    if not exists (select 1 from public.profiles where id = p_user and status = 'approved') then
      raise exception 'Les permissions ne peuvent être attribuées qu''à un compte approuvé' using errcode = '22023';
    end if;
    insert into public.user_permissions(user_id, permission_code, granted_by) values (p_user, p_permission, auth.uid());
  else
    -- Garde-fou : ne jamais retirer la dernière personne capable d'administrer les permissions.
    if p_permission = 'admin.permissions' and (
      select count(*) from public.user_permissions up join public.profiles p on p.id = up.user_id
      where up.permission_code = 'admin.permissions' and p.status = 'approved') <= 1 then
      raise exception 'Impossible de retirer le dernier administrateur des permissions' using errcode = '42501';
    end if;
    delete from public.user_permissions where user_id = p_user and permission_code = p_permission;
  end if;

  insert into public.access_events(user_id, action, details, reason, actor_id)
  values (p_user, case when p_granted then 'permission_granted' else 'permission_revoked' end,
          jsonb_build_object('permission', p_permission), p_reason, auth.uid());
  perform private.audit(case when p_granted then 'permission_grant' else 'permission_revoke' end,
    'user_permissions', p_user::text || ':' || p_permission, null,
    jsonb_build_object('permission', p_permission, 'granted', p_granted), 'admin', p_reason);
end $$;

create or replace function public.admin_upsert_service(
  p_id uuid, p_code text, p_name text, p_description text, p_active boolean, p_sort int)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('admin.settings');
  if p_id is null then
    insert into public.services(code, name, description, active, sort_order)
    values (p_code, p_name, p_description, coalesce(p_active, true), coalesce(p_sort, 0)) returning id into v_id;
  else
    update public.services set code = p_code, name = p_name, description = p_description,
      active = coalesce(p_active, true), sort_order = coalesce(p_sort, 0)
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_upsert_grade(
  p_id uuid, p_name text, p_service uuid, p_rank int, p_active boolean)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('admin.settings');
  if p_id is null then
    insert into public.grades(name, service_id, rank, active)
    values (p_name, p_service, coalesce(p_rank, 0), coalesce(p_active, true)) returning id into v_id;
  else
    update public.grades set name = p_name, service_id = p_service, rank = coalesce(p_rank, 0),
      active = coalesce(p_active, true)
    where id = p_id returning id into v_id;
    if v_id is null then raise exception 'Grade introuvable' using errcode = 'P0002'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb, p_reason text)
returns int language plpgsql security definer
set search_path = '' as $$
declare v_version int;
begin
  perform private.require_perm('admin.settings');
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Un motif est obligatoire pour modifier un paramètre' using errcode = '22023';
  end if;
  select coalesce(max(version), 0) + 1 into v_version from public.settings_versions where key = p_key;
  insert into public.settings_versions(key, version, value, reason, created_by)
  values (p_key, v_version, p_value, p_reason, auth.uid());
  perform private.audit('setting_change', 'settings', p_key, private.setting(p_key), p_value, 'admin', p_reason);
  return v_version;
end $$;

-- Notifications : marquage lu / non-lu de SES notifications uniquement.
create or replace function public.mark_notifications(p_ids uuid[], p_read boolean)
returns int language plpgsql security definer
set search_path = '' as $$
declare v_count int;
begin
  if auth.uid() is null then raise exception 'Authentification requise' using errcode = '28000'; end if;
  update public.notifications set read_at = case when p_read then coalesce(read_at, now()) else null end
  where user_id = auth.uid() and (p_ids is null or id = any(p_ids));
  get diagnostics v_count = row_count;
  return v_count;
end $$;

create or replace function public.set_notification_preference(p_category text, p_in_app boolean)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_approved();
  insert into public.notification_preferences(user_id, category, in_app)
  values (auth.uid(), p_category, p_in_app)
  on conflict (user_id, category) do update set in_app = excluded.in_app;
end $$;

-- Permissions de l'utilisateur courant (pour adapter l'interface ; la sécurité
-- réelle reste dans les politiques et les RPC).
create or replace function public.my_permissions()
returns setof text language sql stable security definer
set search_path = '' as $$
  select up.permission_code from public.user_permissions up
  join public.profiles p on p.id = up.user_id
  where up.user_id = auth.uid() and p.status = 'approved'
$$;

-- =============================================================================
-- RLS
-- =============================================================================
alter table public.services enable row level security;
alter table public.grades enable row level security;
alter table public.permissions enable row level security;
alter table public.profiles enable row level security;
alter table public.user_permissions enable row level security;
alter table public.access_events enable row level security;
alter table public.audit_log enable row level security;
alter table public.notifications enable row level security;
alter table public.notification_preferences enable row level security;
alter table public.settings_versions enable row level security;

-- Aucun accès anonyme.
revoke all on all tables in schema public from anon;
revoke all on all functions in schema public from anon, public;
revoke all on all functions in schema private from public;
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;
alter default privileges in schema private revoke execute on functions from public;
alter default privileges in schema private grant execute on functions to authenticated, service_role;

-- Le client authentifié ne fait que lire ; les écritures passent par les RPC.
revoke insert, update, delete, truncate on all tables in schema public from authenticated;
grant select on public.services, public.grades, public.permissions, public.profiles,
  public.user_permissions, public.access_events, public.audit_log, public.notifications,
  public.notification_preferences, public.settings_versions, public.settings_current to authenticated;

create policy services_read on public.services for select to authenticated using (private.is_approved());
create policy grades_read on public.grades for select to authenticated using (private.is_approved());
create policy permissions_read on public.permissions for select to authenticated using (private.is_approved());

-- Son propre profil est toujours lisible (écran « en attente » / « suspendu »).
create policy profiles_self on public.profiles for select to authenticated using (id = auth.uid());
-- Annuaire : les agents approuvés voient les comptes approuvés.
create policy profiles_directory on public.profiles for select to authenticated
  using (private.is_approved() and status = 'approved');
-- Les administrateurs voient tous les comptes (y compris en attente).
create policy profiles_admin on public.profiles for select to authenticated
  using (private.has_perm('admin.users'));

create policy user_permissions_self on public.user_permissions for select to authenticated
  using (user_id = auth.uid() and private.is_approved());
create policy user_permissions_admin on public.user_permissions for select to authenticated
  using (private.has_any_perm(array['admin.users', 'admin.permissions']));

create policy access_events_self on public.access_events for select to authenticated using (user_id = auth.uid());
create policy access_events_admin on public.access_events for select to authenticated
  using (private.has_perm('admin.users'));

create policy audit_read on public.audit_log for select to authenticated using (private.has_perm('audit.read'));

create policy notifications_self on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notification_prefs_self on public.notification_preferences for select to authenticated
  using (user_id = auth.uid());

create policy settings_read on public.settings_versions for select to authenticated
  using (private.has_perm('admin.settings'));

-- Exécution des RPC : uniquement pour les comptes authentifiés.
grant execute on function
  public.admin_set_account_status(uuid, public.account_status, text),
  public.admin_set_assignment(uuid, text, uuid, uuid, text),
  public.admin_set_permission(uuid, text, boolean, text),
  public.admin_upsert_service(uuid, text, text, text, boolean, int),
  public.admin_upsert_grade(uuid, text, uuid, int, boolean),
  public.admin_set_setting(text, jsonb, text),
  public.mark_notifications(uuid[], boolean),
  public.set_notification_preference(text, boolean),
  public.my_permissions()
to authenticated;
grant execute on all functions in schema private to authenticated, service_role;

-- Audit automatique des tables de configuration.
create trigger audit_services after insert or update or delete on public.services
  for each row execute function private.audit_trigger('admin');
create trigger audit_grades after insert or update or delete on public.grades
  for each row execute function private.audit_trigger('admin');

-- =============================================================================
-- Catalogue des permissions
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('admin.users',            'Administration', 'Approuver, suspendre et affecter les comptes', true),
  ('admin.permissions',      'Administration', 'Attribuer et retirer des permissions', true),
  ('admin.settings',         'Administration', 'Modifier grades, services et paramètres', true),
  ('audit.read',             'Administration', 'Consulter le journal d''audit', true),
  ('discord.manage',         'Administration', 'Configurer Discord et consulter la file d''envoi', true),
  ('dossiers.read',          'Dossiers', 'Consulter les dossiers', false),
  ('dossiers.create',        'Dossiers', 'Créer des dossiers', false),
  ('dossiers.update',        'Dossiers', 'Modifier des dossiers', false),
  ('dossiers.archive',       'Dossiers', 'Archiver des dossiers', false),
  ('dossiers.delete',        'Dossiers', 'Supprimer des dossiers', true),
  ('rh.read',                'Ressources humaines', 'Consulter les données RH', true),
  ('rh.write',               'Ressources humaines', 'Créer et modifier les fiches agents', true),
  ('rh.contracts',           'Ressources humaines', 'Gérer les contrats et avenants', true),
  ('rh.countersign',         'Ressources humaines', 'Contre-signer au nom de la Préfecture', true),
  ('rh.sanctions',           'Ressources humaines', 'Enregistrer les sanctions RH', true),
  ('rh.absences',            'Ressources humaines', 'Gérer les absences', false),
  ('paie.hours',             'Paie', 'Saisir les heures des agents', false),
  ('paie.read',              'Paie', 'Consulter les rémunérations', true),
  ('paie.validate',          'Paie', 'Valider les bulletins de paie', true),
  ('paie.pay',               'Paie', 'Enregistrer les paiements de salaire', true),
  ('paie.rules',             'Paie', 'Modifier taux, primes et retenues', true),
  ('finance.read',           'Finances publiques', 'Consulter les données financières des entreprises', true),
  ('finance.declarations',   'Finances publiques', 'Gérer les déclarations fiscales', true),
  ('finance.payments',       'Finances publiques', 'Enregistrer paiements, dettes et pénalités', true),
  ('finance.rules',          'Finances publiques', 'Modifier les règles fiscales', true),
  ('companies.manage',       'Entreprises', 'Créer et modifier les entreprises et leurs dirigeants', true),
  ('companies.sanctions',    'Entreprises', 'Gérer sanctions, contrôles et litiges', true),
  ('calendar.read',          'Calendrier', 'Consulter le calendrier de la Préfecture', false),
  ('calendar.write',         'Calendrier', 'Créer et modifier des rendez-vous', false),
  ('calendar.override',      'Calendrier', 'Déroger aux disponibilités (justifié)', false),
  ('security.visitors',      'Sécurité', 'Gérer le registre des visiteurs', false),
  ('security.items',         'Sécurité', 'Gérer les objets consignés', false),
  ('security.notes',         'Sécurité', 'Rédiger des notes de sécurité', false),
  ('security.watchlist',     'Sécurité', 'Consulter les signalements', true),
  ('security.watchlist_write','Sécurité', 'Créer, valider et lever des signalements', true),
  ('documents.read',         'Documents', 'Consulter la bibliothèque documentaire', false),
  ('documents.write',        'Documents', 'Publier et versionner des documents', false),
  ('documents.archive',      'Documents', 'Archiver des documents', false),
  ('messages.services',      'Messagerie', 'Créer des conversations de service', false);
