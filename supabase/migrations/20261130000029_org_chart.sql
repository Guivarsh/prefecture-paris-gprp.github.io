-- =============================================================================
-- 0029 — Organigramme : services (boîtes reliées par des flèches, du service
-- parent vers ses sous-services) et étiquettes de personnes (photo, nom,
-- fonction). Visible par tous les comptes validés ; modifiable avec org.manage.
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('org.manage', 'Organigramme', 'Modifier l''organigramme (services, personnes, fonctions, photos)', false)
on conflict (code) do nothing;

-- Photos propres à l'organigramme (personnes sans compte ou photo dédiée).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('org-photos', 'org-photos', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, allowed_mime_types = excluded.allowed_mime_types;
create policy org_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'org-photos' and private.has_perm('org.manage') and name ~ '^[0-9a-f-]{36}\.(png|jpe?g|webp)$');

create table public.org_units (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 80),
  parent_id uuid references public.org_units(id),
  color text not null default '#1f3a8a' check (color ~ '^#[0-9a-f]{6}$'),
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.org_members (
  id uuid primary key default gen_random_uuid(),
  unit_id uuid not null references public.org_units(id) on delete cascade,
  agent_id uuid references public.agents(id) on delete set null,
  display_name text check (display_name is null or length(trim(display_name)) between 1 and 80),
  function text check (function is null or length(function) <= 120),
  photo_path text check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}\.(png|jpe?g|webp)$'),
  is_head boolean not null default false,
  sort_order int not null default 0,
  created_at timestamptz not null default now(),
  check (agent_id is not null or display_name is not null)
);
create index org_members_unit_idx on public.org_members(unit_id, sort_order);

alter table public.org_units enable row level security;
alter table public.org_members enable row level security;
revoke all on public.org_units, public.org_members from anon, authenticated;

-- -----------------------------------------------------------------------------
-- Lecture : l'organigramme complet, noms, fonctions et photos résolus.
-- -----------------------------------------------------------------------------
create or replace function public.org_chart()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_approved() then raise exception 'Compte non validé' using errcode = '42501'; end if;
  return jsonb_build_object(
    'units', coalesce((select jsonb_agg(jsonb_build_object('id', u.id, 'name', u.name, 'parent_id', u.parent_id, 'color', u.color, 'sort_order', u.sort_order)
      order by u.sort_order, u.name) from public.org_units u), '[]'::jsonb),
    'members', coalesce((select jsonb_agg(jsonb_build_object(
        'id', m.id, 'unit_id', m.unit_id, 'agent_id', m.agent_id, 'is_head', m.is_head, 'sort_order', m.sort_order,
        'display_name', m.display_name, 'function', m.function, 'photo_path', m.photo_path,
        'name', coalesce(m.display_name, a.first_name || ' ' || upper(a.last_name)),
        'function_label', coalesce(nullif(m.function, ''), a.position, g.name, ''),
        'profile_photo', p.photo_path, 'avatar_url', p.avatar_url,
        'departed', a.departure_date is not null or a.removed_at is not null)
      order by m.is_head desc, m.sort_order, coalesce(m.display_name, a.last_name))
      from public.org_members m left join public.agents a on a.id = m.agent_id
      left join public.grades g on g.id = a.grade_id left join public.profiles p on p.id = a.profile_id), '[]'::jsonb));
end $$;

-- Personnel proposé pour une étiquette (gestionnaires de l'organigramme).
create or replace function public.org_agents()
returns table (id uuid, name text, function_label text, service text, grade_rank int)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_perm('org.manage');
  return query select a.id, a.first_name || ' ' || upper(a.last_name), coalesce(a.position, g.name, ''), s.name, coalesce(g.rank, 0)
  from public.agents a left join public.grades g on g.id = a.grade_id left join public.services s on s.id = a.service_id
  where a.departure_date is null and a.removed_at is null order by a.last_name, a.first_name;
end $$;

-- -----------------------------------------------------------------------------
-- Modification (org.manage)
-- -----------------------------------------------------------------------------
create or replace function public.org_unit_save(p_id uuid, p_name text, p_parent uuid, p_color text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; v_cur uuid := p_parent; v_depth int := 0;
begin
  perform private.require_perm('org.manage');
  if coalesce(trim(p_name), '') = '' or length(trim(p_name)) > 80 then raise exception 'Nom du service obligatoire (80 caractères au plus)' using errcode = '22023'; end if;
  if coalesce(p_color, '') !~ '^#[0-9a-f]{6}$' then raise exception 'Couleur invalide' using errcode = '22023'; end if;
  if p_parent is not null and not exists (select 1 from public.org_units where id = p_parent) then raise exception 'Service parent introuvable' using errcode = 'P0002'; end if;
  -- Pas de boucle : un service ne peut pas dépendre de lui-même ni d'un de ses sous-services.
  while v_cur is not null and v_id is not null loop
    if v_cur = v_id then raise exception 'Un service ne peut pas dépendre de lui-même ou de l''un de ses sous-services' using errcode = '22023'; end if;
    select parent_id into v_cur from public.org_units where id = v_cur;
    v_depth := v_depth + 1;
    exit when v_depth > 100;
  end loop;
  if v_id is null then
    insert into public.org_units(name, parent_id, color, sort_order)
    values (trim(p_name), p_parent, p_color, coalesce((select max(sort_order) + 1 from public.org_units where parent_id is not distinct from p_parent), 0))
    returning id into v_id;
  else
    update public.org_units set name = trim(p_name), color = p_color, updated_at = now(),
      sort_order = case when parent_id is distinct from p_parent then coalesce((select max(sort_order) + 1 from public.org_units where parent_id is not distinct from p_parent), 0) else sort_order end,
      parent_id = p_parent
    where id = v_id;
    if not found then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('org_unit_save', 'org_units', v_id::text, null, jsonb_build_object('name', trim(p_name), 'parent', p_parent), 'organigramme');
  return v_id;
end $$;

-- Suppression : les sous-services remontent d'un niveau ; les étiquettes du service sont retirées.
create or replace function public.org_unit_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare u public.org_units;
begin
  perform private.require_perm('org.manage');
  select * into u from public.org_units where id = p_id;
  if u.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  update public.org_units set parent_id = u.parent_id, updated_at = now() where parent_id = p_id;
  delete from public.org_units where id = p_id;
  perform private.audit('org_unit_delete', 'org_units', p_id::text, to_jsonb(u), null, 'organigramme');
end $$;

-- Ordre parmi les services de même niveau, ou les personnes d'un même service (-1 / +1).
create or replace function public.org_move(p_kind text, p_id uuid, p_dir int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; i int; j int; v_tmp uuid;
begin
  perform private.require_perm('org.manage');
  if p_kind = 'unit' then
    select array_agg(id order by sort_order, name) into v_ids from public.org_units
    where parent_id is not distinct from (select parent_id from public.org_units where id = p_id);
  elsif p_kind = 'member' then
    select array_agg(id order by sort_order, created_at) into v_ids from public.org_members where unit_id = (select unit_id from public.org_members where id = p_id);
  else raise exception 'Type inconnu' using errcode = '22023';
  end if;
  i := array_position(v_ids, p_id);
  if i is null then raise exception 'Élément introuvable' using errcode = 'P0002'; end if;
  j := i + sign(p_dir)::int;
  if j < 1 or j > array_length(v_ids, 1) then return; end if;
  v_tmp := v_ids[i]; v_ids[i] := v_ids[j]; v_ids[j] := v_tmp;
  if p_kind = 'unit' then
    update public.org_units u set sort_order = x.n - 1 from unnest(v_ids) with ordinality x(id, n) where u.id = x.id;
  else
    update public.org_members m set sort_order = x.n - 1 from unnest(v_ids) with ordinality x(id, n) where m.id = x.id;
  end if;
end $$;

create or replace function public.org_member_save(p_id uuid, p_unit uuid, p_agent uuid, p_name text, p_function text, p_is_head boolean, p_photo text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('org.manage');
  if not exists (select 1 from public.org_units where id = p_unit) then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  if p_agent is null and coalesce(trim(p_name), '') = '' then raise exception 'Choisissez un agent ou indiquez un nom' using errcode = '22023'; end if;
  if p_agent is not null and not exists (select 1 from public.agents where id = p_agent) then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  if length(coalesce(p_function, '')) > 120 or length(coalesce(trim(p_name), '')) > 80 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  if p_photo is not null and p_photo !~ '^[0-9a-f-]{36}\.(png|jpe?g|webp)$' then raise exception 'Photo invalide' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.org_members(unit_id, agent_id, display_name, function, is_head, photo_path, sort_order)
    values (p_unit, p_agent, nullif(trim(coalesce(p_name, '')), ''), nullif(trim(coalesce(p_function, '')), ''), coalesce(p_is_head, false), p_photo,
      coalesce((select max(sort_order) + 1 from public.org_members where unit_id = p_unit), 0))
    returning id into v_id;
  else
    update public.org_members set unit_id = p_unit, agent_id = p_agent, display_name = nullif(trim(coalesce(p_name, '')), ''),
      function = nullif(trim(coalesce(p_function, '')), ''), is_head = coalesce(p_is_head, false), photo_path = p_photo
    where id = v_id;
    if not found then raise exception 'Personne introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('org_member_save', 'org_members', v_id::text, null, jsonb_build_object('unit', p_unit, 'agent', p_agent, 'name', p_name, 'function', p_function), 'organigramme');
  return v_id;
end $$;

create or replace function public.org_member_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('org.manage');
  delete from public.org_members where id = p_id;
  if not found then raise exception 'Personne introuvable' using errcode = 'P0002'; end if;
  perform private.audit('org_member_delete', 'org_members', p_id::text, null, null, 'organigramme');
end $$;

-- Point de départ : la Préfecture, ses services (référentiel) et leurs agents
-- en poste ; le grade le plus élevé de chaque service est désigné responsable.
-- Seuls les éléments absents sont ajoutés (relançable sans doublon).
create or replace function public.org_import_staff()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_root uuid; s record; v_unit uuid; v_units int := 0; v_members int := 0; a record; v_head uuid;
begin
  perform private.require_perm('org.manage');
  select id into v_root from public.org_units where parent_id is null order by sort_order limit 1;
  if v_root is null then
    insert into public.org_units(name, color) values ('Préfecture de police', '#1f3a8a') returning id into v_root;
    v_units := v_units + 1;
  end if;
  for s in select * from public.services where active order by sort_order, name loop
    select id into v_unit from public.org_units where lower(name) = lower(s.name) limit 1;
    if v_unit is null then
      insert into public.org_units(name, parent_id, color, sort_order) values (s.name, v_root, '#2563eb', coalesce(s.sort_order, 0)) returning id into v_unit;
      v_units := v_units + 1;
    end if;
    select a2.id into v_head from public.agents a2 left join public.grades g on g.id = a2.grade_id
    where a2.service_id = s.id and a2.departure_date is null and a2.removed_at is null order by coalesce(g.rank, 0) desc, a2.last_name limit 1;
    for a in select a2.id from public.agents a2 left join public.grades g on g.id = a2.grade_id
             where a2.service_id = s.id and a2.departure_date is null and a2.removed_at is null
               and not exists (select 1 from public.org_members m where m.agent_id = a2.id)
             order by coalesce(g.rank, 0) desc, a2.last_name loop
      insert into public.org_members(unit_id, agent_id, is_head, sort_order)
      values (v_unit, a.id, a.id = v_head and not exists (select 1 from public.org_members where unit_id = v_unit and is_head), v_members);
      v_members := v_members + 1;
    end loop;
  end loop;
  -- Agents sans service : rattachés à la Préfecture.
  for a in select a2.id from public.agents a2 left join public.grades g on g.id = a2.grade_id
           where a2.service_id is null and a2.departure_date is null and a2.removed_at is null
             and not exists (select 1 from public.org_members m where m.agent_id = a2.id)
           order by coalesce(g.rank, 0) desc, a2.last_name loop
    insert into public.org_members(unit_id, agent_id, sort_order) values (v_root, a.id, v_members);
    v_members := v_members + 1;
  end loop;
  perform private.audit('org_import_staff', 'org_units', v_root::text, null, jsonb_build_object('units', v_units, 'members', v_members), 'organigramme');
  return jsonb_build_object('units', v_units, 'members', v_members);
end $$;

grant execute on function public.org_chart(), public.org_agents(), public.org_unit_save(uuid, text, uuid, text), public.org_unit_delete(uuid),
  public.org_move(text, uuid, int), public.org_member_save(uuid, uuid, uuid, text, text, boolean, text), public.org_member_delete(uuid),
  public.org_import_staff() to authenticated;
