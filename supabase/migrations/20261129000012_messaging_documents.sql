-- =============================================================================
-- 0012 — Messagerie interne (§29) et bibliothèque documentaire (§31).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Messagerie
-- -----------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('direct', 'service', 'inter_services', 'groupe')),
  title text,
  direct_key text unique,              -- paire triée d'identifiants pour les messages directs
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  last_message_at timestamptz,
  archived boolean not null default false,
  check (kind = 'direct' or coalesce(trim(title), '') <> '')
);
create table public.conversation_members (
  conversation_id uuid not null references public.conversations(id),
  profile_id uuid not null references public.profiles(id),
  added_by uuid references public.profiles(id),
  added_at timestamptz not null default now(),
  left_at timestamptz,
  primary key (conversation_id, profile_id)
);
create table public.conversation_services (
  conversation_id uuid not null references public.conversations(id),
  service_id uuid not null references public.services(id),
  primary key (conversation_id, service_id)
);
create table public.conversation_reads (
  conversation_id uuid not null references public.conversations(id),
  profile_id uuid not null references public.profiles(id),
  last_read_at timestamptz not null default now(),
  primary key (conversation_id, profile_id)
);
create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id),
  author_id uuid references public.profiles(id),
  author_name text not null,
  body text not null default '' check (length(body) <= 4000),
  attachments jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  check (length(trim(body)) > 0 or jsonb_array_length(attachments) > 0)
);
create index messages_conv_idx on public.messages(conversation_id, created_at desc);
create trigger messages_nodelete before delete on public.messages for each row execute function private.forbid_delete();
create trigger messages_noupdate before update on public.messages for each row execute function private.forbid_update();

-- Participant : membre explicite actif, ou membre d'un service rattaché.
create or replace function private.in_conversation(p_conv uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_approved() and (
    exists (select 1 from public.conversation_members m where m.conversation_id = p_conv and m.profile_id = auth.uid() and m.left_at is null)
    or exists (select 1 from public.conversation_services cs join public.profiles p on p.service_id = cs.service_id
               where cs.conversation_id = p_conv and p.id = auth.uid()))
$$;

create or replace function private.conversation_recipients(p_conv uuid)
returns setof uuid language sql stable security definer set search_path = '' as $$
  select m.profile_id from public.conversation_members m join public.profiles p on p.id = m.profile_id
  where m.conversation_id = p_conv and m.left_at is null and p.status = 'approved'
  union
  select p.id from public.conversation_services cs join public.profiles p on p.service_id = cs.service_id
  where cs.conversation_id = p_conv and p.status = 'approved'
$$;

create or replace function public.conversation_open_direct(p_other uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_key text; v uuid;
begin
  perform private.require_approved();
  if p_other = auth.uid() then raise exception 'Choisissez un autre destinataire' using errcode = '22023'; end if;
  if not exists (select 1 from public.profiles where id = p_other and status = 'approved') then raise exception 'Destinataire introuvable' using errcode = 'P0002'; end if;
  v_key := least(auth.uid()::text, p_other::text) || ':' || greatest(auth.uid()::text, p_other::text);
  select id into v from public.conversations where direct_key = v_key;
  if v is null then
    insert into public.conversations(kind, direct_key, created_by) values ('direct', v_key, auth.uid()) returning id into v;
    insert into public.conversation_members(conversation_id, profile_id, added_by) values (v, auth.uid(), auth.uid()), (v, p_other, auth.uid());
  end if;
  return v;
end $$;

-- Conversation de service, inter-services ou de groupe (permission messages.services).
create or replace function public.conversation_create(p_kind text, p_title text, p_services uuid[], p_members uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform private.require_perm('messages.services');
  if p_kind not in ('service', 'inter_services', 'groupe') then raise exception 'Type invalide' using errcode = '22023'; end if;
  if p_kind = 'service' and coalesce(array_length(p_services, 1), 0) <> 1 then raise exception 'Une conversation de service concerne un service' using errcode = '22023'; end if;
  if p_kind = 'inter_services' and coalesce(array_length(p_services, 1), 0) < 2 then raise exception 'Au moins deux services' using errcode = '22023'; end if;
  if p_kind = 'groupe' and coalesce(array_length(p_members, 1), 0) < 1 then raise exception 'Au moins un participant' using errcode = '22023'; end if;
  insert into public.conversations(kind, title, created_by) values (p_kind, trim(p_title), auth.uid()) returning id into v;
  insert into public.conversation_services(conversation_id, service_id) select v, unnest(coalesce(p_services, '{}'));
  insert into public.conversation_members(conversation_id, profile_id, added_by)
    select v, x, auth.uid() from unnest(array_append(coalesce(p_members, '{}'), auth.uid())) x
    join public.profiles p on p.id = x and p.status = 'approved' on conflict do nothing;
  perform private.audit('conversation_create', 'conversations', v::text, null, jsonb_build_object('kind', p_kind, 'title', p_title, 'services', p_services), 'messagerie');
  return v;
end $$;

create or replace function public.conversation_add_member(p_conv uuid, p_profile uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.in_conversation(p_conv) or (select kind from public.conversations where id = p_conv) = 'direct' then
    raise exception 'Ajout impossible' using errcode = '42501';
  end if;
  insert into public.conversation_members(conversation_id, profile_id, added_by) values (p_conv, p_profile, auth.uid())
  on conflict (conversation_id, profile_id) do update set left_at = null, added_by = auth.uid(), added_at = now();
end $$;

create or replace function public.conversation_leave(p_conv uuid)
returns void language sql security definer set search_path = '' as $$
  update public.conversation_members set left_at = now() where conversation_id = p_conv and profile_id = auth.uid()
$$;

-- p_attachments : [{ path, name, size, type }] — fichiers déjà déposés dans message-files/<conversation>/…
create or replace function public.message_send(p_conv uuid, p_body text, p_attachments jsonb default '[]')
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; a jsonb; r uuid; v_title text; v_name text := private.actor_name();
begin
  if not private.in_conversation(p_conv) then raise exception 'Vous ne participez pas à cette conversation' using errcode = '42501'; end if;
  for a in select * from jsonb_array_elements(coalesce(p_attachments, '[]')) loop
    if split_part(a ->> 'path', '/', 1) <> p_conv::text then raise exception 'Pièce jointe invalide' using errcode = '42501'; end if;
  end loop;
  insert into public.messages(conversation_id, author_id, author_name, body, attachments)
  values (p_conv, auth.uid(), v_name, coalesce(trim(p_body), ''), coalesce(p_attachments, '[]')) returning id into v;
  update public.conversations set last_message_at = now() where id = p_conv;
  insert into public.conversation_reads(conversation_id, profile_id, last_read_at) values (p_conv, auth.uid(), now())
  on conflict (conversation_id, profile_id) do update set last_read_at = now();
  select coalesce(title, 'Message de ' || v_name) into v_title from public.conversations where id = p_conv;
  -- Une notification par conversation tant que le destinataire n'a pas lu (pas de contenu divulgué).
  for r in select * from private.conversation_recipients(p_conv) loop
    if r <> auth.uid() then
      perform private.notify(r, 'messagerie', v_title, null, '/messagerie/' || p_conv, 'normal', 'conversations', p_conv::text,
        'conv-' || p_conv || '-' || coalesce((select extract(epoch from last_read_at)::bigint::text from public.conversation_reads where conversation_id = p_conv and profile_id = r), '0'));
    end if;
  end loop;
  return v;
end $$;

create or replace function public.conversation_mark_read(p_conv uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.in_conversation(p_conv) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  insert into public.conversation_reads(conversation_id, profile_id, last_read_at) values (p_conv, auth.uid(), now())
  on conflict (conversation_id, profile_id) do update set last_read_at = now();
  update public.notifications set read_at = now() where user_id = auth.uid() and entity = 'conversations' and entity_id = p_conv::text and read_at is null;
end $$;

-- Liste des conversations de l'utilisateur avec non-lus.
create or replace function public.my_conversations()
returns table (id uuid, kind text, title text, last_message_at timestamptz, unread bigint, other_name text, other_id uuid, other_photo text, other_avatar text)
language sql stable security definer set search_path = '' as $$
  select c.id, c.kind, c.title, c.last_message_at,
    (select count(*) from public.messages m where m.conversation_id = c.id and m.author_id is distinct from auth.uid()
       and m.created_at > coalesce((select last_read_at from public.conversation_reads r where r.conversation_id = c.id and r.profile_id = auth.uid()), '-infinity')),
    o.name, o.id, o.photo_path, o.avatar_url
  from public.conversations c
  left join lateral (select p.id, coalesce(p.rp_name, p.discord_username) as name, p.photo_path, p.avatar_url
                     from public.conversation_members m join public.profiles p on p.id = m.profile_id
                     where c.kind = 'direct' and m.conversation_id = c.id and m.profile_id <> auth.uid() limit 1) o on true
  where private.in_conversation(c.id) and not c.archived
  order by coalesce(c.last_message_at, c.created_at) desc
$$;

-- Stockage privé des pièces jointes : message-files/<conversation_id>/…
insert into storage.buckets(id, name, public, file_size_limit) values ('message-files', 'message-files', false, 10485760)
on conflict (id) do update set public = false;
create policy msg_files_read on storage.objects for select to authenticated
  using (bucket_id = 'message-files' and private.in_conversation(private.safe_uuid((storage.foldername(name))[1])));
create policy msg_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'message-files' and private.in_conversation(private.safe_uuid((storage.foldername(name))[1])));

-- -----------------------------------------------------------------------------
-- Bibliothèque documentaire
-- -----------------------------------------------------------------------------
create table public.document_categories (
  code text primary key, label text not null, default_permission text references public.permissions(code), sort_order int not null default 0
);
insert into public.document_categories(code, label, default_permission, sort_order) values
  ('arrete', 'Arrêtés', null, 1), ('note_service', 'Notes de service', null, 2), ('contrat', 'Contrats', 'rh.read', 3),
  ('avenant', 'Avenants', 'rh.read', 4), ('bulletin', 'Bulletins', 'paie.read', 5), ('fiscal', 'Documents fiscaux', 'finance.read', 6),
  ('juridique', 'Documents juridiques', null, 7), ('entreprise', 'Pièces d’entreprise', 'finance.read', 8),
  ('securite', 'Documents de sécurité', 'security.visitors', 9), ('autre', 'Autres', null, 10);

create table public.documents (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  title text not null check (length(trim(title)) between 2 and 200),
  category text not null references public.document_categories(code),
  description text,
  tags text[] not null default '{}',
  -- Droits de consultation
  visibility text not null default 'tous' check (visibility in ('tous', 'services', 'permission', 'personnes')),
  visibility_services uuid[] not null default '{}',
  visibility_permission text references public.permissions(code),
  visibility_profiles uuid[] not null default '{}',
  company_id uuid references public.companies(id),
  agent_id uuid references public.agents(id),
  status text not null default 'actif' check (status in ('actif', 'archive')),
  current_version int not null default 0,
  pinned boolean not null default false,
  created_by uuid references public.profiles(id), created_by_name text, created_at timestamptz not null default now(),
  archived_by uuid references public.profiles(id), archived_at timestamptz, archive_reason text,
  check (visibility <> 'permission' or visibility_permission is not null)
);
create trigger documents_nodelete before delete on public.documents for each row execute function private.forbid_delete();
create table public.document_versions (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id),
  version int not null,
  storage_path text not null unique,
  file_name text not null,
  mime_type text not null,
  size_bytes bigint not null check (size_bytes > 0),
  note text,
  uploaded_by uuid references public.profiles(id), uploaded_by_name text, uploaded_at timestamptz not null default now(),
  unique (document_id, version)
);
create trigger document_versions_nodelete before delete on public.document_versions for each row execute function private.forbid_delete();
create trigger document_versions_noupdate before update on public.document_versions for each row execute function private.forbid_update();

create or replace function private.can_read_document(p_doc uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.documents d where d.id = p_doc and (
      private.has_perm('documents.write')
      or (d.company_id is not null and private.can_read_company(d.company_id))
      or (d.agent_id is not null and (private.has_perm('rh.read') or private.is_my_agent_id(d.agent_id)))
      or (private.has_perm('documents.read') and d.company_id is null and d.agent_id is null and (
            d.visibility = 'tous'
         or (d.visibility = 'services' and exists (select 1 from public.profiles p where p.id = auth.uid() and p.service_id = any(d.visibility_services)))
         or (d.visibility = 'permission' and private.has_perm(d.visibility_permission))
         or (d.visibility = 'personnes' and auth.uid() = any(d.visibility_profiles))))
    ))
$$;

create or replace function public.document_create(p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_cat public.document_categories; v_vis text := coalesce(p_data ->> 'visibility', 'tous'); v_perm text := nullif(p_data ->> 'visibility_permission', '');
begin
  perform private.require_perm('documents.write');
  select * into v_cat from public.document_categories where code = p_data ->> 'category';
  if v_cat.code is null then raise exception 'Catégorie inconnue' using errcode = '22023'; end if;
  -- Documents RH, financiers et de sécurité : jamais publics.
  if v_cat.default_permission is not null and v_vis = 'tous' then v_vis := 'permission'; v_perm := coalesce(v_perm, v_cat.default_permission); end if;
  insert into public.documents(ref, title, category, description, tags, visibility, visibility_services, visibility_permission, visibility_profiles,
    company_id, agent_id, pinned, created_by, created_by_name)
  values (private.new_ref('DOC'), trim(p_data ->> 'title'), v_cat.code, nullif(trim(p_data ->> 'description'), ''),
    coalesce(array(select jsonb_array_elements_text(p_data -> 'tags')), '{}'), v_vis,
    coalesce(array(select (jsonb_array_elements_text(p_data -> 'visibility_services'))::uuid), '{}'), v_perm,
    coalesce(array(select (jsonb_array_elements_text(p_data -> 'visibility_profiles'))::uuid), '{}'),
    nullif(p_data ->> 'company_id', '')::uuid, nullif(p_data ->> 'agent_id', '')::uuid, coalesce((p_data ->> 'pinned')::boolean, false),
    auth.uid(), private.actor_name())
  returning id into v;
  perform private.audit('document_create', 'documents', v::text, null, p_data, 'documents');
  return v;
end $$;

-- Nouvelle version (le fichier est déjà déposé dans documents/<document_id>/…) ; aucune version n'est écrasée.
create or replace function public.document_add_version(p_doc uuid, p_path text, p_name text, p_mime text, p_size bigint, p_note text)
returns int language plpgsql security definer set search_path = '' as $$
declare d public.documents; v int;
begin
  perform private.require_perm('documents.write');
  select * into d from public.documents where id = p_doc for update;
  if d.id is null or d.status <> 'actif' then raise exception 'Document introuvable ou archivé' using errcode = '22023'; end if;
  if split_part(p_path, '/', 1) <> p_doc::text then raise exception 'Chemin de fichier invalide' using errcode = '42501'; end if;
  v := d.current_version + 1;
  insert into public.document_versions(document_id, version, storage_path, file_name, mime_type, size_bytes, note, uploaded_by, uploaded_by_name)
  values (p_doc, v, p_path, p_name, p_mime, p_size, nullif(trim(p_note), ''), auth.uid(), private.actor_name());
  update public.documents set current_version = v where id = p_doc;
  perform private.audit('document_version', 'documents', p_doc::text, null, jsonb_build_object('version', v, 'file', p_name), 'documents', p_note);
  return v;
end $$;

create or replace function public.document_archive(p_doc uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('documents.archive');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.documents set status = 'archive', archived_by = auth.uid(), archived_at = now(), archive_reason = p_reason where id = p_doc and status = 'actif';
  if not found then raise exception 'Document introuvable ou déjà archivé' using errcode = 'P0002'; end if;
  perform private.audit('document_archive', 'documents', p_doc::text, null, null, 'documents', p_reason);
end $$;

insert into storage.buckets(id, name, public, file_size_limit) values ('documents', 'documents', false, 20971520)
on conflict (id) do update set public = false;
create policy documents_files_read on storage.objects for select to authenticated
  using (bucket_id = 'documents' and private.can_read_document(private.safe_uuid((storage.foldername(name))[1])));
create policy documents_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'documents' and private.has_perm('documents.write')
              and exists (select 1 from public.documents d where d.id = private.safe_uuid((storage.foldername(name))[1]) and d.status = 'actif'));

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.conversation_members enable row level security;
alter table public.conversation_services enable row level security;
alter table public.conversation_reads enable row level security;
alter table public.messages enable row level security;
alter table public.document_categories enable row level security;
alter table public.documents enable row level security;
alter table public.document_versions enable row level security;
revoke all on public.conversations, public.conversation_members, public.conversation_services, public.conversation_reads, public.messages,
  public.document_categories, public.documents, public.document_versions from anon, authenticated;
grant select on public.conversations, public.conversation_members, public.conversation_services, public.conversation_reads, public.messages,
  public.document_categories, public.documents, public.document_versions to authenticated;

create policy conv_read on public.conversations for select to authenticated using (private.in_conversation(id));
create policy conv_members_read on public.conversation_members for select to authenticated using (private.in_conversation(conversation_id));
create policy conv_services_read on public.conversation_services for select to authenticated using (private.in_conversation(conversation_id));
create policy conv_reads_self on public.conversation_reads for select to authenticated using (profile_id = auth.uid());
create policy messages_read on public.messages for select to authenticated using (private.in_conversation(conversation_id));
create policy doc_cat_read on public.document_categories for select to authenticated using (private.is_approved());
create policy documents_read on public.documents for select to authenticated using (private.can_read_document(id));
create policy doc_versions_read on public.document_versions for select to authenticated using (private.can_read_document(document_id));

grant execute on function public.conversation_open_direct(uuid), public.conversation_create(text, text, uuid[], uuid[]),
  public.conversation_add_member(uuid, uuid), public.conversation_leave(uuid), public.message_send(uuid, text, jsonb),
  public.conversation_mark_read(uuid), public.my_conversations(), public.document_create(jsonb),
  public.document_add_version(uuid, text, text, text, bigint, text), public.document_archive(uuid, text) to authenticated;

alter publication supabase_realtime add table public.messages;
