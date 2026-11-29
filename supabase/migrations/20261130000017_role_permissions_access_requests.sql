-- =============================================================================
-- 0017 — Permissions attribuées aux grades et aux services (en plus des
-- permissions individuelles) et formulaire de demande d'accès (nom, prénom,
-- accès Préfecture ou entreprise). À l'approbation d'une demande Préfecture,
-- la fiche RH est créée : il ne reste qu'à attribuer grade et service.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Permissions par grade et par service
-- -----------------------------------------------------------------------------
create table public.grade_permissions (
  grade_id uuid not null references public.grades(id) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  primary key (grade_id, permission_code)
);
create table public.service_permissions (
  service_id uuid not null references public.services(id) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  primary key (service_id, permission_code)
);

-- Permissions effectives d'un compte approuvé : individuelles ∪ grade ∪ service
-- (un grade ou un service retiré ne donne plus rien).
create or replace function private.effective_permissions(p_user uuid)
returns table (permission_code text, source text, source_id uuid)
language sql stable security definer set search_path = '' as $$
  select up.permission_code, 'individuelle', null::uuid from public.user_permissions up
    join public.profiles p on p.id = up.user_id where up.user_id = p_user and p.status = 'approved'
  union all
  select gp.permission_code, 'grade', g.id from public.profiles p join public.grades g on g.id = p.grade_id and g.removed_at is null
    join public.grade_permissions gp on gp.grade_id = g.id where p.id = p_user and p.status = 'approved'
  union all
  select sp.permission_code, 'service', s.id from public.profiles p join public.services s on s.id = p.service_id and s.removed_at is null
    join public.service_permissions sp on sp.service_id = s.id where p.id = p_user and p.status = 'approved'
$$;

create or replace function private.has_perm(p_code text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.effective_permissions(auth.uid()) e where e.permission_code = p_code)
$$;
create or replace function private.has_any_perm(p_codes text[])
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.effective_permissions(auth.uid()) e where e.permission_code = any(p_codes))
$$;
create or replace function public.my_permissions()
returns setof text language sql stable security definer set search_path = '' as $$
  select distinct e.permission_code from private.effective_permissions(auth.uid()) e
$$;

-- Comptes approuvés détenant une permission, quelle qu'en soit l'origine.
create or replace function private.holders_of(p_perm text)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select p.id from public.profiles p where p.status = 'approved' and (
    exists (select 1 from public.user_permissions up where up.user_id = p.id and up.permission_code = p_perm)
    or exists (select 1 from public.grade_permissions gp join public.grades g on g.id = gp.grade_id and g.removed_at is null
               where gp.grade_id = p.grade_id and gp.permission_code = p_perm)
    or exists (select 1 from public.service_permissions sp join public.services s on s.id = sp.service_id and s.removed_at is null
               where sp.service_id = p.service_id and sp.permission_code = p_perm))
$$;

create or replace function private.notify_perm(
  p_perm text, p_category text, p_title text, p_body text default null,
  p_link text default null, p_priority text default 'normal',
  p_entity text default null, p_entity_id text default null, p_dedupe text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare r uuid;
begin
  for r in select * from private.holders_of(p_perm) loop
    perform private.notify(r, p_category, p_title, p_body, p_link, p_priority, p_entity, p_entity_id, p_dedupe);
  end loop;
end $$;

-- Garde-fou : au moins un compte doit pouvoir administrer les permissions.
create or replace function private.assert_permission_admin_left()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from private.holders_of('admin.permissions')) then
    raise exception 'Impossible : plus aucun compte ne pourrait administrer les permissions' using errcode = '42501';
  end if;
end $$;

create or replace function public.admin_set_permission(
  p_user uuid, p_permission text, p_granted boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_had boolean;
begin
  perform private.require_perm('admin.permissions');
  if not exists (select 1 from public.permissions where code = p_permission) then
    raise exception 'Permission inconnue : %', p_permission using errcode = '22023';
  end if;
  select exists (select 1 from public.user_permissions where user_id = p_user and permission_code = p_permission) into v_had;
  if v_had = p_granted then return; end if;
  if p_granted then
    if not exists (select 1 from public.profiles where id = p_user and status = 'approved') then
      raise exception 'Les permissions ne peuvent être attribuées qu''à un compte approuvé' using errcode = '22023';
    end if;
    insert into public.user_permissions(user_id, permission_code, granted_by) values (p_user, p_permission, auth.uid());
  else
    delete from public.user_permissions where user_id = p_user and permission_code = p_permission;
    perform private.assert_permission_admin_left();
  end if;
  insert into public.access_events(user_id, action, details, reason, actor_id)
  values (p_user, case when p_granted then 'permission_granted' else 'permission_revoked' end,
          jsonb_build_object('permission', p_permission), p_reason, auth.uid());
  perform private.audit(case when p_granted then 'permission_grant' else 'permission_revoke' end,
    'user_permissions', p_user::text || ':' || p_permission, null,
    jsonb_build_object('permission', p_permission, 'granted', p_granted), 'admin', p_reason);
end $$;

create or replace function public.admin_set_role_permission(p_kind text, p_id uuid, p_permission text, p_granted boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  perform private.require_perm('admin.permissions');
  if not exists (select 1 from public.permissions where code = p_permission) then
    raise exception 'Permission inconnue : %', p_permission using errcode = '22023';
  end if;
  if p_kind = 'grade' then
    select name into v_name from public.grades where id = p_id and removed_at is null;
    if v_name is null then raise exception 'Grade introuvable' using errcode = 'P0002'; end if;
    if p_granted then insert into public.grade_permissions(grade_id, permission_code, granted_by) values (p_id, p_permission, auth.uid()) on conflict do nothing;
    else delete from public.grade_permissions where grade_id = p_id and permission_code = p_permission; end if;
  elsif p_kind = 'service' then
    select name into v_name from public.services where id = p_id and removed_at is null;
    if v_name is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
    if p_granted then insert into public.service_permissions(service_id, permission_code, granted_by) values (p_id, p_permission, auth.uid()) on conflict do nothing;
    else delete from public.service_permissions where service_id = p_id and permission_code = p_permission; end if;
  else
    raise exception 'Type inconnu : grade ou service attendu' using errcode = '22023';
  end if;
  if not p_granted then perform private.assert_permission_admin_left(); end if;
  perform private.audit(case when p_granted then 'role_permission_grant' else 'role_permission_revoke' end,
    p_kind || '_permissions', p_id::text || ':' || p_permission, null,
    jsonb_build_object(p_kind, v_name, 'permission', p_permission, 'granted', p_granted), 'admin', p_reason);
end $$;

-- -----------------------------------------------------------------------------
-- Demande d'accès
-- -----------------------------------------------------------------------------
alter table public.profiles
  add column first_name text check (first_name is null or length(trim(first_name)) between 1 and 80),
  add column last_name text check (last_name is null or length(trim(last_name)) between 1 and 80),
  add column access_kind text check (access_kind in ('prefecture', 'entreprise')),
  add column company_name text check (company_name is null or length(trim(company_name)) between 2 and 120),
  add column request_note text check (request_note is null or length(request_note) <= 500),
  add column requested_at timestamptz;

create or replace function public.request_access(p_first_name text, p_last_name text, p_kind text, p_company text default null, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare p public.profiles; v_first boolean;
begin
  select * into p from public.profiles where id = auth.uid() for update;
  if p.id is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p.status <> 'pending' then raise exception 'Votre demande a déjà été traitée' using errcode = '22023'; end if;
  if coalesce(trim(p_first_name), '') = '' or coalesce(trim(p_last_name), '') = '' then
    raise exception 'Nom et prénom obligatoires' using errcode = '22023';
  end if;
  if p_kind not in ('prefecture', 'entreprise') then raise exception 'Type d''accès invalide' using errcode = '22023'; end if;
  if p_kind = 'entreprise' and coalesce(trim(p_company), '') = '' then
    raise exception 'Nom de l''entreprise obligatoire' using errcode = '22023';
  end if;
  v_first := p.requested_at is null;
  update public.profiles set first_name = trim(p_first_name), last_name = trim(p_last_name),
    rp_name = initcap(trim(p_first_name)) || ' ' || upper(trim(p_last_name)), access_kind = p_kind,
    company_name = case when p_kind = 'entreprise' then trim(p_company) end, request_note = nullif(trim(coalesce(p_note, '')), ''),
    requested_at = coalesce(requested_at, now())
  where id = p.id;
  insert into public.access_events(user_id, action, details, actor_id)
  values (p.id, 'assignment_changed', jsonb_build_object('demande', jsonb_build_object('prenom', trim(p_first_name), 'nom', trim(p_last_name),
    'type', p_kind, 'entreprise', p_company)), p.id);
  if v_first then
    if p_kind = 'prefecture' then
      perform private.notify_perm('admin.users', 'compte', 'Demande d''accès Préfecture : ' || initcap(trim(p_first_name)) || ' ' || upper(trim(p_last_name)),
        null, '/admin/comptes/' || p.id, 'high', 'profiles', p.id::text, 'request-' || p.id);
    else
      perform private.notify_perm('companies.manage', 'entreprises', 'Demande d''accès dirigeant : ' || trim(p_company)
        || ' (' || initcap(trim(p_first_name)) || ' ' || upper(trim(p_last_name)) || ')', null, '/entreprises?demandes=1', 'high', 'profiles', p.id::text, 'request-' || p.id);
    end if;
  end if;
end $$;

-- Fiche RH créée (ou rattachée) à l'approbation d'une demande Préfecture.
create or replace function private.ensure_agent_for_profile(p_user uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare p public.profiles; v_id uuid; v_after jsonb;
begin
  select * into p from public.profiles where id = p_user;
  if p.discord_id is null or p.first_name is null or p.last_name is null then return null; end if;
  select id into v_id from public.agents where discord_id = p.discord_id;
  if v_id is null then
    insert into public.agents(discord_id, last_name, first_name, grade_id, service_id, arrival_date, access_granted, created_by, profile_id)
    values (p.discord_id, upper(p.last_name), initcap(p.first_name), p.grade_id, p.service_id, current_date, true, auth.uid(), p.id)
    returning id into v_id;
    select to_jsonb(a) - array['created_at', 'updated_at'] into v_after from public.agents a where id = v_id;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_id, 'creation', v_after, 'Fiche créée à l''approbation de la demande d''accès', auth.uid(),
      (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid()));
    perform private.audit('agent_create', 'agents', v_id::text, null, v_after, 'rh', 'Approbation de la demande d''accès');
  end if;
  return v_id;
end $$;

create or replace function public.admin_set_account_status(
  p_user uuid, p_status public.account_status, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old public.account_status; v_discord text; v_kind text;
begin
  perform private.require_perm('admin.users');
  if p_user = auth.uid() then
    raise exception 'Vous ne pouvez pas modifier le statut de votre propre compte' using errcode = '42501';
  end if;
  select status, discord_id, access_kind into v_old, v_discord, v_kind from public.profiles where id = p_user for update;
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
  if v_old = 'approved' then perform private.assert_permission_admin_left(); end if;
  insert into public.access_events(user_id, action, from_status, to_status, reason, actor_id)
  values (p_user, 'status_changed', v_old, p_status, p_reason, auth.uid());
  perform private.audit('account_status', 'profiles', p_user::text,
    jsonb_build_object('status', v_old), jsonb_build_object('status', p_status), 'admin', p_reason);
  if p_status = 'approved' then
    if coalesce(v_kind, 'prefecture') = 'prefecture' then perform private.ensure_agent_for_profile(p_user); end if;
    perform private.notify(p_user, 'compte', 'Votre accès a été approuvé', null, '/', 'high');
  end if;
end $$;

-- Affectation : le grade et le service du compte sont aussi ceux de la fiche RH.
create or replace function public.admin_set_assignment(
  p_user uuid, p_rp_name text, p_grade uuid, p_service uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v_before jsonb; v_agent public.agents;
begin
  perform private.require_perm('admin.users');
  select jsonb_build_object('rp_name', rp_name, 'grade_id', grade_id, 'service_id', service_id)
    into v_before from public.profiles where id = p_user for update;
  if v_before is null then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_rp_name is not null and length(trim(p_rp_name)) < 2 then raise exception 'Nom RP invalide' using errcode = '22023'; end if;
  update public.profiles set rp_name = nullif(trim(p_rp_name), ''), grade_id = p_grade, service_id = p_service where id = p_user;
  perform private.assert_permission_admin_left();
  select a.* into v_agent from public.agents a join public.profiles p on p.discord_id = a.discord_id where p.id = p_user;
  if v_agent.id is not null and (v_agent.grade_id is distinct from p_grade or v_agent.service_id is distinct from p_service) then
    update public.agents set grade_id = p_grade, service_id = p_service where id = v_agent.id;
    insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
    values (v_agent.id, 'modification', jsonb_build_object(
        'grade_id', jsonb_build_object('avant', v_agent.grade_id, 'apres', p_grade),
        'service_id', jsonb_build_object('avant', v_agent.service_id, 'apres', p_service)),
      coalesce(p_reason, 'Affectation depuis l''administration des comptes'), auth.uid(),
      (select coalesce(rp_name, discord_username) from public.profiles where id = auth.uid()));
  end if;
  insert into public.access_events(user_id, action, details, reason, actor_id)
  values (p_user, 'assignment_changed', jsonb_build_object('before', v_before, 'after',
    jsonb_build_object('rp_name', p_rp_name, 'grade_id', p_grade, 'service_id', p_service)), p_reason, auth.uid());
  perform private.audit('assignment', 'profiles', p_user::text, v_before,
    jsonb_build_object('rp_name', p_rp_name, 'grade_id', p_grade, 'service_id', p_service), 'admin', p_reason);
end $$;

-- Demandes d'accès dirigeant en attente (pour la gestion des entreprises).
create or replace function public.company_access_requests()
returns table (profile_id uuid, discord_id text, discord_username text, first_name text, last_name text, company_name text,
  request_note text, requested_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, p.discord_id, p.discord_username, p.first_name, p.last_name, p.company_name, p.request_note, p.requested_at
  from public.profiles p
  where private.has_perm('companies.manage') and p.status = 'pending' and p.access_kind = 'entreprise' and p.discord_id is not null
    and not exists (select 1 from public.company_access a where a.discord_id = p.discord_id and a.revoked_at is null
                    and (a.valid_until is null or a.valid_until > now()))
  order by p.requested_at
$$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.grade_permissions enable row level security;
alter table public.service_permissions enable row level security;
revoke all on public.grade_permissions, public.service_permissions from anon, authenticated;
grant select on public.grade_permissions, public.service_permissions to authenticated;
create policy grade_permissions_read on public.grade_permissions for select to authenticated
  using (private.has_any_perm(array['admin.users', 'admin.permissions', 'admin.settings']));
create policy service_permissions_read on public.service_permissions for select to authenticated
  using (private.has_any_perm(array['admin.users', 'admin.permissions', 'admin.settings']));

grant execute on function public.admin_set_role_permission(text, uuid, text, boolean, text), public.request_access(text, text, text, text, text),
  public.company_access_requests() to authenticated;
