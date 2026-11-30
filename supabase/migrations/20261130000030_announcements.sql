-- =============================================================================
-- 0030 — Espace informations : informations et notes de service, avec texte,
-- images et fichiers joints. Public : agents de la Préfecture (comptes
-- validés), entreprises (dirigeants et déclarants habilités), ou les deux.
-- Option « fenêtre à la prochaine connexion » : affichée à chaque destinataire
-- jusqu'à ce qu'il indique l'avoir lue.
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('info.publish', 'Informations', 'Publier des informations et notes de service pour la Préfecture', false),
  ('info.companies', 'Informations', 'Publier des annonces pour les entreprises (finances publiques)', false)
on conflict (code) do nothing;

insert into storage.buckets(id, name, public, file_size_limit)
values ('announcements', 'announcements', false, 15728640)
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit;

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('information', 'note_service')),
  title text not null check (length(trim(title)) between 1 and 160),
  body text not null default '' check (length(body) <= 20000),
  audience text not null check (audience in ('prefecture', 'entreprises', 'tous')),
  popup boolean not null default false,
  pinned boolean not null default false,
  expires_on date,
  created_by uuid references public.profiles(id),
  author_name text,
  published_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index announcements_published_idx on public.announcements(published_at desc);
create trigger announcements_nodelete before delete on public.announcements for each row execute function private.forbid_delete();

create table public.announcement_files (
  id uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  path text not null unique,
  name text not null check (length(name) between 1 and 160),
  mime text not null default 'application/octet-stream',
  size bigint not null default 0,
  is_image boolean not null default false,
  sort_order int not null default 0
);

create table public.announcement_reads (
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (announcement_id, user_id)
);

-- -----------------------------------------------------------------------------
-- Qui voit quoi
-- -----------------------------------------------------------------------------
create or replace function private.is_company_user() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_access a join public.profiles p on p.discord_id = a.discord_id
    where p.id = auth.uid() and p.status in ('pending', 'approved') and not a.suspended and a.revoked_at is null
      and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))
$$;

create or replace function private.can_publish_audience(p_audience text) returns boolean language sql stable security definer set search_path = '' as $$
  select case p_audience
    when 'prefecture' then private.has_perm('info.publish')
    when 'entreprises' then private.has_perm('info.companies')
    when 'tous' then private.has_perm('info.publish') and private.has_perm('info.companies')
    else false end
$$;

create or replace function private.can_read_announcement(p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcements a where a.id = p_id and (
    private.can_publish_audience(a.audience)
    or (a.archived_at is null and (a.expires_on is null or a.expires_on >= (now() at time zone 'Europe/Paris')::date) and (
      (a.audience in ('prefecture', 'tous') and private.is_approved())
      or (a.audience in ('entreprises', 'tous') and private.is_company_user())))))
$$;

-- -----------------------------------------------------------------------------
-- Publication
-- p_files : [{path, name, mime, size}] — fichiers déjà déposés dans le stockage.
-- -----------------------------------------------------------------------------
create or replace function public.announcement_save(p_id uuid, p_kind text, p_title text, p_body text, p_audience text,
  p_popup boolean, p_pinned boolean, p_expires date, p_files jsonb, p_reset_reads boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; old public.announcements; f jsonb; i int := 0;
begin
  if not private.can_publish_audience(p_audience) then
    raise exception 'Permission refusée : publication pour %', case p_audience when 'entreprises' then 'les entreprises' when 'tous' then 'la Préfecture et les entreprises' else 'la Préfecture' end
      using errcode = '42501';
  end if;
  if p_kind not in ('information', 'note_service') then raise exception 'Type invalide' using errcode = '22023'; end if;
  if coalesce(trim(p_title), '') = '' or length(trim(p_title)) > 160 then raise exception 'Titre obligatoire (160 caractères au plus)' using errcode = '22023'; end if;
  if length(coalesce(p_body, '')) > 20000 then raise exception 'Texte trop long (20 000 caractères au plus)' using errcode = '22023'; end if;
  if coalesce(trim(p_body), '') = '' and coalesce(jsonb_array_length(p_files), 0) = 0 then raise exception 'Ajoutez un texte, une image ou un fichier' using errcode = '22023'; end if;
  if p_files is not null and (jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 20) then raise exception '20 fichiers au plus' using errcode = '22023'; end if;
  if v_id is not null then
    select * into old from public.announcements where id = v_id for update;
    if old.id is null then raise exception 'Information introuvable' using errcode = 'P0002'; end if;
    if not private.can_publish_audience(old.audience) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  end if;
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]')) loop
    if coalesce(f ->> 'path', '') !~ '^[0-9a-f-]{36}/[^/]{1,160}$' then raise exception 'Fichier invalide' using errcode = '22023'; end if;
    if not exists (select 1 from storage.objects where bucket_id = 'announcements' and name = f ->> 'path') then raise exception 'Fichier introuvable : %', f ->> 'name' using errcode = 'P0002'; end if;
    if exists (select 1 from public.announcement_files x where x.path = f ->> 'path' and x.announcement_id is distinct from v_id) then raise exception 'Fichier déjà utilisé' using errcode = '22023'; end if;
  end loop;

  if v_id is null then
    insert into public.announcements(kind, title, body, audience, popup, pinned, expires_on, created_by, author_name)
    values (p_kind, trim(p_title), coalesce(p_body, ''), p_audience, coalesce(p_popup, false), coalesce(p_pinned, false), p_expires, auth.uid(), private.actor_name())
    returning id into v_id;
  else
    update public.announcements set kind = p_kind, title = trim(p_title), body = coalesce(p_body, ''), audience = p_audience,
      popup = coalesce(p_popup, false), pinned = coalesce(p_pinned, false), expires_on = p_expires, updated_at = now()
    where id = v_id;
    -- Fenêtre à nouveau affichée à tous (information importante modifiée).
    if coalesce(p_reset_reads, false) then delete from public.announcement_reads where announcement_id = v_id; end if;
    delete from public.announcement_files where announcement_id = v_id and path not in (select x ->> 'path' from jsonb_array_elements(coalesce(p_files, '[]')) x);
  end if;
  for f in select * from jsonb_array_elements(coalesce(p_files, '[]')) loop
    insert into public.announcement_files(announcement_id, path, name, mime, size, is_image, sort_order)
    values (v_id, f ->> 'path', left(coalesce(nullif(trim(f ->> 'name'), ''), 'fichier'), 160), coalesce(f ->> 'mime', 'application/octet-stream'),
      coalesce((f ->> 'size')::bigint, 0), coalesce(f ->> 'mime', '') ~ '^image/(png|jpeg|gif|webp)$', i)
    on conflict (path) do update set sort_order = excluded.sort_order, name = excluded.name;
    i := i + 1;
  end loop;
  perform private.audit(case when p_id is null then 'announcement_create' else 'announcement_update' end, 'announcements', v_id::text,
    case when old.id is not null then jsonb_build_object('title', old.title, 'audience', old.audience) end,
    jsonb_build_object('title', trim(p_title), 'audience', p_audience, 'popup', p_popup, 'files', i), 'informations');
  return v_id;
end $$;

create or replace function public.announcement_archive(p_id uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.announcements;
begin
  select * into a from public.announcements where id = p_id;
  if a.id is null then raise exception 'Information introuvable' using errcode = 'P0002'; end if;
  if not private.can_publish_audience(a.audience) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  update public.announcements set archived_at = case when p_archived then now() end, updated_at = now() where id = p_id;
  perform private.audit(case when p_archived then 'announcement_archive' else 'announcement_restore' end, 'announcements', p_id::text, null, null, 'informations');
end $$;

-- Lecture : marque l'information comme lue (la fenêtre ne s'affiche plus).
create or replace function public.announcement_mark_read(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_read_announcement(p_id) then raise exception 'Information introuvable' using errcode = 'P0002'; end if;
  insert into public.announcement_reads(announcement_id, user_id) values (p_id, auth.uid()) on conflict do nothing;
end $$;

-- Fenêtres à afficher à la connexion : informations « popup » visibles et non lues.
create or replace function public.announcements_popup()
returns setof public.announcements language sql stable security definer set search_path = '' as $$
  select a.* from public.announcements a
  where a.popup and a.archived_at is null and (a.expires_on is null or a.expires_on >= (now() at time zone 'Europe/Paris')::date)
    and ((a.audience in ('prefecture', 'tous') and private.is_approved()) or (a.audience in ('entreprises', 'tous') and private.is_company_user()))
    and not exists (select 1 from public.announcement_reads r where r.announcement_id = a.id and r.user_id = auth.uid())
  order by a.published_at
$$;

-- Nombre de lecteurs (publication).
create or replace function public.announcement_read_count(p_id uuid)
returns int language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.announcements a where a.id = p_id and private.can_publish_audience(a.audience)) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return (select count(*) from public.announcement_reads where announcement_id = p_id);
end $$;

-- -----------------------------------------------------------------------------
-- Accès
-- -----------------------------------------------------------------------------
alter table public.announcements enable row level security;
alter table public.announcement_files enable row level security;
alter table public.announcement_reads enable row level security;
revoke all on public.announcements, public.announcement_files, public.announcement_reads from anon, authenticated;
grant select on public.announcements, public.announcement_files to authenticated;
grant select on public.announcement_reads to authenticated;
create policy ann_read on public.announcements for select to authenticated using (private.can_read_announcement(id));
create policy annf_read on public.announcement_files for select to authenticated using (private.can_read_announcement(announcement_id));
create policy annr_read on public.announcement_reads for select to authenticated using (user_id = auth.uid());

create or replace function private.can_read_announcement_file(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcement_files f where f.path = p_name and private.can_read_announcement(f.announcement_id))
    or (private.has_any_perm(array['info.publish', 'info.companies']) and not exists (select 1 from public.announcement_files f where f.path = p_name))
$$;
create policy announcements_files_read on storage.objects for select to authenticated
  using (bucket_id = 'announcements' and private.can_read_announcement_file(name));
create policy announcements_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'announcements' and private.has_any_perm(array['info.publish', 'info.companies']) and name ~ '^[0-9a-f-]{36}/[^/]{1,160}$');

grant execute on function public.announcement_save(uuid, text, text, text, text, boolean, boolean, date, jsonb, boolean),
  public.announcement_archive(uuid, boolean), public.announcement_mark_read(uuid), public.announcements_popup(),
  public.announcement_read_count(uuid) to authenticated;
