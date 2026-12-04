-- =============================================================================
-- Gestion de crise : carte opérationnelle interactive.
-- Fonds de carte (images) gérés dans l'administration ; pour chaque dispositif,
-- la Préfecture dessine des zones, lignes, cercles, icônes et annotations
-- (titre, description, image). Les services engagés consultent la carte.
-- Coordonnées exprimées en pixels de l'image du fond de carte.
-- =============================================================================

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('crise-cartes', 'crise-cartes', false, 26214400, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = false, allowed_mime_types = excluded.allowed_mime_types;

create table public.crise_cartes (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 2 and 120),
  path text not null unique check (path ~ '^fonds/[0-9a-f-]{36}/[^/]{1,160}$'),
  width int not null check (width between 64 and 20000),
  height int not null check (height between 64 and 20000),
  is_default boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by_name text,
  updated_at timestamptz not null default now()
);
create unique index crise_cartes_one_default on public.crise_cartes ((true)) where is_default and active;

alter table public.crise_dispositifs add column carte_id uuid references public.crise_cartes(id);

create table public.crise_carte_elements (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  kind text not null check (kind in ('zone', 'ligne', 'cercle', 'icone', 'texte')),
  geom jsonb not null,
  color text not null default '#dc2626' check (color ~ '^#[0-9a-fA-F]{6}$'),
  icon text check (icon is null or icon ~ '^[a-z_]{1,30}$'),
  title text check (title is null or length(title) <= 160),
  description text check (description is null or length(description) <= 4000),
  image_path text check (image_path is null or image_path ~ '^el/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,160}$'),
  visible_services boolean not null default true,
  created_at timestamptz not null default now(), created_by_name text,
  updated_at timestamptz not null default now(), updated_by_name text,
  removed_at timestamptz, removed_by_name text
);
create index crise_carte_elements_dispositif on public.crise_carte_elements(dispositif_id) where removed_at is null;

-- -----------------------------------------------------------------------------
-- Contrôles
-- -----------------------------------------------------------------------------
create or replace function private.crise_map_admin() returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['crise.manage', 'admin.settings'])
$$;

create or replace function private.crise_pt(p jsonb) returns jsonb language plpgsql immutable as $$
begin
  if jsonb_typeof(p) <> 'array' or jsonb_array_length(p) <> 2 or jsonb_typeof(p -> 0) <> 'number' or jsonb_typeof(p -> 1) <> 'number'
     or abs((p ->> 0)::numeric) > 100000 or abs((p ->> 1)::numeric) > 100000 then
    raise exception 'Coordonnées invalides' using errcode = '22023';
  end if;
  return jsonb_build_array(round((p ->> 0)::numeric, 2), round((p ->> 1)::numeric, 2));
end $$;

create or replace function private.crise_geom(p_kind text, g jsonb) returns jsonb language plpgsql immutable as $$
declare pts jsonb := '[]'::jsonb; x jsonb; r numeric;
begin
  if g is null or jsonb_typeof(g) <> 'object' then raise exception 'Géométrie manquante' using errcode = '22023'; end if;
  if p_kind in ('zone', 'ligne') then
    if jsonb_typeof(g -> 'points') <> 'array' then raise exception 'Géométrie invalide' using errcode = '22023'; end if;
    if jsonb_array_length(g -> 'points') < (array[3, 2])[(p_kind = 'ligne')::int + 1] or jsonb_array_length(g -> 'points') > 500 then
      raise exception 'Nombre de points invalide' using errcode = '22023';
    end if;
    for x in select * from jsonb_array_elements(g -> 'points') loop pts := pts || jsonb_build_array(private.crise_pt(x)); end loop;
    return jsonb_build_object('points', pts);
  elsif p_kind = 'cercle' then
    begin r := (g ->> 'radius')::numeric; exception when others then r := null; end;
    if r is null or r <= 0 or r > 100000 then raise exception 'Rayon invalide' using errcode = '22023'; end if;
    return jsonb_build_object('center', private.crise_pt(g -> 'center'), 'radius', round(r, 2));
  else
    return jsonb_build_object('point', private.crise_pt(g -> 'point'));
  end if;
end $$;

create or replace function private.can_read_crise_map_file(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select case
    when p_name like 'fonds/%' then private.crise_staff() or private.crise_map_admin() or private.is_service_member()
    when p_name ~ '^el/[0-9a-f-]{36}/' then exists (
      select 1 from public.crise_carte_elements e where e.image_path = p_name and e.removed_at is null
        and (private.crise_staff() or (e.visible_services and private.can_read_crise(e.dispositif_id))))
      or (private.crise_manager() and split_part(p_name, '/', 2) ~ '^[0-9a-f-]{36}$')
    else false end
$$;

-- -----------------------------------------------------------------------------
-- Fonds de carte (paramètres)
-- -----------------------------------------------------------------------------
create or replace function public.crise_carte_fond_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_def boolean := coalesce((p ->> 'is_default')::boolean, false); c public.crise_cartes;
begin
  if not private.crise_map_admin() then raise exception 'Permission refusée : crise.manage ou admin.settings' using errcode = '42501'; end if;
  if v_def then update public.crise_cartes set is_default = false where is_default and id is distinct from p_id; end if;
  if p_id is null then
    insert into public.crise_cartes(name, path, width, height, is_default, created_by_name)
    values (private.crise_txt(p, 'name', 120, 'Nom de la carte'), private.crise_txt(p, 'path', 200, 'Fichier'),
      coalesce(private.crise_int(p, 'width'), 0), coalesce(private.crise_int(p, 'height'), 0),
      v_def or not exists (select 1 from public.crise_cartes where is_default and active), private.actor_name())
    returning id into v_id;
  else
    update public.crise_cartes set name = private.crise_txt(p, 'name', 120, 'Nom de la carte'), is_default = v_def or (is_default and active), updated_at = now()
    where id = p_id returning * into c;
    if c.id is null then raise exception 'Carte introuvable' using errcode = 'P0002'; end if;
    v_id := p_id;
  end if;
  perform private.audit('crise_carte', 'crise_cartes', v_id::text, null, (select to_jsonb(x) from public.crise_cartes x where id = v_id), 'crise');
  return v_id;
end $$;

create or replace function public.crise_carte_fond_set_active(p_id uuid, p_active boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.crise_cartes;
begin
  if not private.crise_map_admin() then raise exception 'Permission refusée : crise.manage ou admin.settings' using errcode = '42501'; end if;
  update public.crise_cartes set active = coalesce(p_active, false), is_default = case when coalesce(p_active, false) then is_default else false end, updated_at = now()
  where id = p_id returning * into c;
  if c.id is null then raise exception 'Carte introuvable' using errcode = 'P0002'; end if;
end $$;

-- Fond de carte utilisé par un dispositif.
create or replace function public.crise_dispositif_carte(p_dispositif uuid, p_carte uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; c public.crise_cartes;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_dispositif);
  select * into c from public.crise_cartes where id = p_carte and active;
  if c.id is null then raise exception 'Carte introuvable ou archivée' using errcode = 'P0002'; end if;
  if d.carte_id is not distinct from p_carte then return; end if;
  update public.crise_dispositifs set carte_id = p_carte, updated_at = now() where id = p_dispositif;
  perform private.crise_log(p_dispositif, null, 'carte_fond', 'Fond de carte : ' || c.name);
end $$;

-- -----------------------------------------------------------------------------
-- Éléments de la carte d'un dispositif
-- -----------------------------------------------------------------------------
create or replace function public.crise_carte_element_save(p_id uuid, p_dispositif uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare e public.crise_carte_elements; v_new public.crise_carte_elements; v_kind text := coalesce(p ->> 'kind', ''); v_img text := private.crise_txt(p, 'image_path', 260);
  v_color text := coalesce(nullif(p ->> 'color', ''), '#dc2626'); v_icon text := nullif(p ->> 'icon', '');
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  if p_id is not null then
    select * into e from public.crise_carte_elements where id = p_id and removed_at is null;
    if e.id is null then raise exception 'Élément introuvable' using errcode = 'P0002'; end if;
    p_dispositif := e.dispositif_id; v_kind := e.kind;
  end if;
  perform private.crise_lock(p_dispositif);
  if v_kind not in ('zone', 'ligne', 'cercle', 'icone', 'texte') then raise exception 'Type d''élément inconnu' using errcode = '22023'; end if;
  if v_color !~ '^#[0-9a-fA-F]{6}$' then raise exception 'Couleur invalide' using errcode = '22023'; end if;
  if v_icon is not null and v_icon !~ '^[a-z_]{1,30}$' then raise exception 'Icône invalide' using errcode = '22023'; end if;
  if v_img is not null and v_img !~ ('^el/' || p_dispositif || '/[0-9a-f-]{36}/[^/]{1,160}$') then raise exception 'Image invalide' using errcode = '22023'; end if;
  if v_kind = 'texte' and private.crise_txt(p, 'title', 160) is null then raise exception 'Texte de l''annotation obligatoire' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.crise_carte_elements(dispositif_id, kind, geom, color, icon, title, description, image_path, visible_services, created_by_name, updated_by_name)
    values (p_dispositif, v_kind, private.crise_geom(v_kind, p -> 'geom'), v_color, v_icon, private.crise_txt(p, 'title', 160), private.crise_txt(p, 'description', 4000),
      v_img, coalesce((p ->> 'visible_services')::boolean, true), private.actor_name(), private.actor_name())
    returning * into v_new;
    perform private.crise_log(p_dispositif, null, 'carte_ajout', 'Carte : ' || case v_kind when 'zone' then 'zone' when 'ligne' then 'tracé' when 'cercle' then 'périmètre'
      when 'icone' then 'icône' else 'annotation' end || ' ajouté(e)' || coalesce(' — ' || v_new.title, ''), jsonb_build_object('element', v_new.id));
  else
    update public.crise_carte_elements set geom = case when p ? 'geom' then private.crise_geom(v_kind, p -> 'geom') else geom end,
      color = case when p ? 'color' then v_color else color end, icon = case when p ? 'icon' then v_icon else icon end,
      title = case when p ? 'title' then private.crise_txt(p, 'title', 160) else title end,
      description = case when p ? 'description' then private.crise_txt(p, 'description', 4000) else description end,
      image_path = case when p ? 'image_path' then v_img else image_path end,
      visible_services = case when p ? 'visible_services' then coalesce((p ->> 'visible_services')::boolean, true) else visible_services end,
      updated_at = now(), updated_by_name = private.actor_name()
    where id = p_id returning * into v_new;
    if (p - 'geom') <> '{}'::jsonb then
      perform private.crise_log(p_dispositif, null, 'carte_modification', 'Carte : élément modifié' || coalesce(' — ' || v_new.title, ''), jsonb_build_object('element', p_id));
    end if;
  end if;
  return v_new.id;
end $$;

create or replace function public.crise_carte_element_remove(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.crise_carte_elements;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  select * into e from public.crise_carte_elements where id = p_id and removed_at is null;
  if e.id is null then raise exception 'Élément introuvable' using errcode = 'P0002'; end if;
  perform private.crise_lock(e.dispositif_id);
  update public.crise_carte_elements set removed_at = now(), removed_by_name = private.actor_name() where id = p_id;
  perform private.crise_log(e.dispositif_id, null, 'carte_retrait', 'Carte : élément supprimé' || coalesce(' — ' || e.title, ''), jsonb_build_object('element', p_id));
end $$;

-- -----------------------------------------------------------------------------
-- RLS, stockage, Realtime, droits
-- -----------------------------------------------------------------------------
alter table public.crise_cartes enable row level security;
alter table public.crise_carte_elements enable row level security;
create policy ccarte_read on public.crise_cartes for select to authenticated
  using (private.crise_staff() or private.crise_map_admin() or private.is_service_member());
create policy cel_read on public.crise_carte_elements for select to authenticated
  using (private.crise_staff() or (removed_at is null and visible_services and private.can_read_crise(dispositif_id)));
grant select on public.crise_cartes, public.crise_carte_elements to authenticated;

create policy crise_cartes_read on storage.objects for select to authenticated using (bucket_id = 'crise-cartes' and private.can_read_crise_map_file(name));
create policy crise_cartes_insert on storage.objects for insert to authenticated with check (bucket_id = 'crise-cartes' and (
  (private.crise_map_admin() and name ~ '^fonds/[0-9a-f-]{36}/[^/]{1,160}$')
  or (private.crise_manager() and name ~ '^el/[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,160}$')));

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    alter publication supabase_realtime add table public.crise_carte_elements;
  end if;
end $$;

revoke all on function public.crise_carte_fond_save(uuid, jsonb), public.crise_carte_fond_set_active(uuid, boolean), public.crise_dispositif_carte(uuid, uuid),
  public.crise_carte_element_save(uuid, uuid, jsonb), public.crise_carte_element_remove(uuid) from public, anon;
grant execute on function public.crise_carte_fond_save(uuid, jsonb), public.crise_carte_fond_set_active(uuid, boolean), public.crise_dispositif_carte(uuid, uuid),
  public.crise_carte_element_save(uuid, uuid, jsonb), public.crise_carte_element_remove(uuid) to authenticated;
revoke all on function private.crise_map_admin(), private.crise_pt(jsonb), private.crise_geom(text, jsonb), private.can_read_crise_map_file(text) from public, anon;
