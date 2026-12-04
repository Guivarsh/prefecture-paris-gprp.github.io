-- =============================================================================
-- Aperçu « Voir en tant que » (lecture seule)
-- -----------------------------------------------------------------------------
-- Un administrateur titulaire de la permission admin.view_as ouvre un aperçu
-- sur un autre compte (dirigeant d'entreprise, membre d'un service public,
-- agent…). Pendant l'aperçu, chaque requête API porte l'en-tête x-view-as :
-- la fonction de pré-requête PostgREST vérifie l'aperçu actif, substitue
-- l'identité (auth.uid()) et passe la transaction en LECTURE SEULE. Le site
-- affiche donc exactement les menus et les données de la personne, sans
-- aucune écriture possible. Chaque ouverture est journalisée.
-- =============================================================================

insert into public.permissions(code, category, label, description, sensitive) values
  ('admin.view_as', 'Administration', 'Voir le site en tant que…',
   'Consulter le site du point de vue d''un autre compte (entreprise, service public, agent), en lecture seule. Chaque aperçu est journalisé.', true)
on conflict (code) do nothing;

-- Attribuée d'office aux administrateurs des permissions.
insert into public.user_permissions(user_id, permission_code)
  select up.user_id, 'admin.view_as' from public.user_permissions up
  join public.profiles p on p.id = up.user_id
  where up.permission_code = 'admin.permissions' and p.status = 'approved'
on conflict do nothing;

create table public.view_as_sessions (
  id uuid primary key default gen_random_uuid(),
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  target_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '4 hours',
  ended_at timestamptz,
  check (viewer_id <> target_id)
);
create index view_as_sessions_viewer_idx on public.view_as_sessions(viewer_id, started_at desc);
alter table public.view_as_sessions enable row level security;
create policy view_as_sessions_read on public.view_as_sessions for select to authenticated
  using (viewer_id = auth.uid() or private.has_perm('admin.activity'));
grant select on public.view_as_sessions to authenticated;

-- Identité réelle pendant un aperçu (null hors aperçu).
create or replace function private.view_as_real()
returns uuid language sql stable set search_path = '' as $$
  select nullif(current_setting('app.view_as_real', true), '')::uuid
$$;

-- Pré-requête PostgREST : sans en-tête x-view-as, ne fait rien.
create or replace function public.view_as_pre_request()
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_hdr text;
  v_target uuid;
  v_real uuid;
  v_claims jsonb;
begin
  -- Ne doit jamais faire échouer une requête ordinaire (sans en-tête d'aperçu).
  begin
    v_hdr := nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-view-as';
  exception when others then
    return;
  end;
  if v_hdr is null or v_hdr = '' then return; end if;
  v_real := auth.uid();
  begin
    v_target := v_hdr::uuid;
  exception when others then
    raise exception 'Aperçu terminé : rechargez la page' using errcode = '42501', hint = 'VIEW_AS_ENDED';
  end;
  if v_real is null or not private.has_perm('admin.view_as') or not exists (
      select 1 from public.view_as_sessions s
      where s.viewer_id = v_real and s.target_id = v_target and s.ended_at is null and s.expires_at > now()) then
    raise exception 'Aperçu terminé : rechargez la page' using errcode = '42501', hint = 'VIEW_AS_ENDED';
  end if;
  perform set_config('app.view_as_real', v_real::text, true);
  perform set_config('request.jwt.claim.sub', v_target::text, true);
  v_claims := nullif(current_setting('request.jwt.claims', true), '')::jsonb;
  if v_claims is not null then
    perform set_config('request.jwt.claims', jsonb_set(v_claims, '{sub}', to_jsonb(v_target::text))::text, true);
  end if;
  perform set_config('transaction_read_only', 'on', true);
end $$;
grant execute on function public.view_as_pre_request() to anon, authenticated, service_role;

-- Comptes, entreprises et services publics consultables.
create or replace function public.view_as_targets()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
begin
  perform private.require_perm('admin.view_as');
  return jsonb_build_object(
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', p.id, 'name', coalesce(p.rp_name, p.discord_username, 'Compte sans nom'), 'discord', p.discord_username,
        'avatar_url', p.avatar_url, 'status', p.status, 'grade', g.name, 'service', s.name,
        'companies', (select coalesce(jsonb_agg(distinct c.name), '[]') from public.company_access a join public.companies c on c.id = a.company_id
                      where a.discord_id = p.discord_id and not a.suspended and a.revoked_at is null
                        and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())),
        'budget', (select coalesce(jsonb_agg(distinct b.name), '[]') from public.budget_account_members m join public.budget_accounts b on b.id = m.account_id
                   where m.discord_id = p.discord_id and m.revoked_at is null and b.active),
        'allowed', p.id <> v_me and not exists (select 1 from public.user_permissions up where up.user_id = p.id and up.permission_code = 'admin.view_as'))
        order by coalesce(p.rp_name, p.discord_username))
      from public.profiles p
      left join public.grades g on g.id = p.grade_id
      left join public.services s on s.id = p.service_id), '[]'),
    'companies', coalesce((
      select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'code', c.code, 'members', (
        select coalesce(jsonb_agg(jsonb_build_object('discord_id', a.discord_id, 'role', a.role, 'profile_id', p.id,
          'name', coalesce(p.rp_name, l.rp_name, p.discord_username, a.discord_id)) order by a.role, coalesce(p.rp_name, l.rp_name)), '[]')
        from public.company_access a
        left join public.profiles p on p.discord_id = a.discord_id
        left join public.company_leaders l on l.id = a.leader_id
        where a.company_id = c.id and not a.suspended and a.revoked_at is null
          and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))) order by c.name)
      from public.companies c where c.active), '[]'),
    'services', coalesce((
      select jsonb_agg(jsonb_build_object('id', b.id, 'name', b.name, 'kind', b.kind, 'members', (
        select coalesce(jsonb_agg(jsonb_build_object('discord_id', m.discord_id, 'role', m.role, 'profile_id', p.id,
          'name', coalesce(p.rp_name, m.name)) order by m.role desc, m.name), '[]')
        from public.budget_account_members m left join public.profiles p on p.discord_id = m.discord_id
        where m.account_id = b.id and m.revoked_at is null)) order by b.sort_order, b.name)
      from public.budget_accounts b where b.active), '[]'));
end $$;

create or replace function public.view_as_start(p_target uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_me uuid := auth.uid();
  v_name text;
begin
  if private.view_as_real() is not null then
    raise exception 'Quittez d''abord l''aperçu en cours' using errcode = '42501';
  end if;
  perform private.require_perm('admin.view_as');
  select coalesce(rp_name, discord_username, 'Compte sans nom') into v_name from public.profiles where id = p_target;
  if v_name is null then raise exception 'Compte introuvable' using errcode = '22023'; end if;
  if p_target = v_me then raise exception 'Choisissez un autre compte que le vôtre' using errcode = '22023'; end if;
  if exists (select 1 from public.user_permissions where user_id = p_target and permission_code = 'admin.view_as') then
    raise exception 'Impossible de voir le site en tant qu''un autre administrateur des aperçus' using errcode = '42501';
  end if;
  update public.view_as_sessions set ended_at = now() where viewer_id = v_me and ended_at is null;
  insert into public.view_as_sessions(viewer_id, target_id) values (v_me, p_target);
  perform private.audit('view_as_start', 'profiles', p_target::text, null, jsonb_build_object('name', v_name), 'admin');
  return jsonb_build_object('id', p_target, 'name', v_name);
end $$;

create or replace function public.view_as_stop()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if private.view_as_real() is not null then
    raise exception 'Quittez l''aperçu sans l''en-tête d''aperçu' using errcode = '42501';
  end if;
  update public.view_as_sessions set ended_at = now() where viewer_id = auth.uid() and ended_at is null;
end $$;

revoke execute on function public.view_as_targets(), public.view_as_start(uuid), public.view_as_stop() from public, anon;
grant execute on function public.view_as_targets(), public.view_as_start(uuid), public.view_as_stop() to authenticated;

-- Branchement de la pré-requête sur l'API (Supabase).
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'authenticator') then
    execute 'alter role authenticator set pgrst.db_pre_request = ''public.view_as_pre_request''';
    perform pg_notify('pgrst', 'reload config');
  end if;
end $$;
