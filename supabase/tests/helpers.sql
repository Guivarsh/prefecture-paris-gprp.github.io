-- Outils de test : création de comptes et changement d'identité.
create schema tests;
grant usage on schema tests to authenticated, anon, service_role;

-- Crée un utilisateur Discord (déclenche la création du profil « en attente »).
create function tests.create_user(p_name text, p_discord text) returns uuid language plpgsql as $$
declare v uuid;
begin
  insert into auth.users(email, raw_user_meta_data)
  values (p_name || '@test', jsonb_build_object('provider_id', p_discord, 'full_name', p_name))
  returning id into v;
  return v;
end $$;

-- Approuve directement (en tant que superutilisateur) et attribue des permissions.
create function tests.approve(p_user uuid, p_perms text[] default '{}') returns void language plpgsql as $$
begin
  update public.profiles set status = 'approved', rp_name = coalesce(rp_name, discord_username) where id = p_user;
  insert into public.user_permissions(user_id, permission_code)
    select p_user, unnest(p_perms) on conflict do nothing;
end $$;

-- Bascule la session sur un utilisateur authentifié (comme PostgREST).
create function tests.login(p_user uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claim.sub', p_user::text, false);
  perform set_config('request.jwt.claim.role', 'authenticated', false);
  execute 'set role authenticated';
end $$;
grant execute on function tests.login(uuid) to authenticated, anon, service_role;

create function tests.logout() returns void language plpgsql as $$
begin
  execute 'reset role';
  perform set_config('request.jwt.claim.sub', '', false);
  perform set_config('request.jwt.claim.role', '', false);
end $$;
grant execute on function tests.logout() to authenticated, anon, service_role;

-- Assertions
create function tests.ok(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if p_cond is distinct from true then raise exception 'ÉCHEC : %', p_msg; end if;
  raise notice 'ok - %', p_msg;
end $$;
grant execute on function tests.ok(boolean, text) to authenticated, anon, service_role;

-- Vérifie qu'une instruction échoue (optionnellement avec un SQLSTATE précis).
create function tests.throws(p_sql text, p_msg text, p_state text default null) returns void language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if p_state is not null and sqlstate <> p_state then
      raise exception 'ÉCHEC : % (SQLSTATE % attendu, % obtenu : %)', p_msg, p_state, sqlstate, sqlerrm;
    end if;
    raise notice 'ok - % (%)', p_msg, sqlerrm;
    return;
  end;
  raise exception 'ÉCHEC : % (aucune erreur levée)', p_msg;
end $$;
grant execute on function tests.throws(text, text, text) to authenticated, anon, service_role;

create function tests.count(p_sql text) returns bigint language plpgsql as $$
declare v bigint;
begin execute 'select count(*) from (' || p_sql || ') q' into v; return v; end $$;
grant execute on function tests.count(text) to authenticated, anon, service_role;
