-- =============================================================================
-- 0028 — Générateur de documents : modèles (Word, odt, PDF) à balises,
-- cases du formulaire 100 % personnalisables (ajout / suppression, type,
-- liste de choix, obligatoire), chaque case liée à au moins une balise du
-- document. Les modèles sont versionnés (fichier figé, empreinte SHA-256) ;
-- un document généré garde sa version de modèle et les valeurs saisies, il est
-- reproduit à l'identique à chaque consultation.
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('docgen.use', 'Documents', 'Générer des documents à partir des modèles', false),
  ('docgen.manage', 'Documents', 'Gérer les modèles de documents (fichiers, cases, balises) et voir tous les documents générés', true)
on conflict (code) do nothing;

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('doc-templates', 'doc-templates', false, 10485760, array['application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text'])
on conflict (id) do update set public = false, allowed_mime_types = excluded.allowed_mime_types;

create table public.doc_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  description text check (description is null or length(description) <= 500),
  archived_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger doc_templates_nodelete before delete on public.doc_templates for each row execute function private.forbid_delete();

create table public.doc_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.doc_templates(id),
  version int not null,
  format text not null check (format in ('docx', 'odt', 'pdf')),
  path text not null,
  file_name text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tags text[] not null,
  fields jsonb not null,
  mapping jsonb not null,
  reason text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (template_id, version)
);
create trigger dtv_nodelete before delete on public.doc_template_versions for each row execute function private.forbid_delete();
create trigger dtv_noupdate before update on public.doc_template_versions for each row execute function private.forbid_update();

create table public.generated_documents (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  template_id uuid not null references public.doc_templates(id),
  version_id uuid not null references public.doc_template_versions(id),
  title text not null check (length(trim(title)) between 1 and 160),
  values jsonb not null,
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  deleted_by_name text,
  deleted_reason text
);
create index generated_documents_created_idx on public.generated_documents(created_by, created_at desc);
create trigger generated_documents_nodelete before delete on public.generated_documents for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Validation d'une version : cases du formulaire et correspondance balise → valeur.
-- -----------------------------------------------------------------------------
create or replace function private.docgen_auto_keys() returns text[] language sql immutable as $$
  select array['reference', 'titre', 'date_du_jour', 'auteur', 'signature_auteur']
$$;

create or replace function private.validate_docgen(p_tags text[], p_fields jsonb, p_mapping jsonb)
returns void language plpgsql immutable as $$
declare f jsonb; k text; e jsonb; keys text[] := '{}'; o jsonb; v_label text;
begin
  if jsonb_typeof(p_fields) <> 'array' then raise exception 'Cases du formulaire invalides' using errcode = '22023'; end if;
  if jsonb_array_length(p_fields) > 60 then raise exception '60 cases au maximum' using errcode = '22023'; end if;
  for f in select * from jsonb_array_elements(p_fields) loop
    k := f ->> 'key';
    v_label := trim(coalesce(f ->> 'label', ''));
    if coalesce(k, '') !~ '^[a-z][a-z0-9_]{0,39}$' then raise exception 'Identifiant de case invalide : %', coalesce(k, '(vide)') using errcode = '22023'; end if;
    if k = any(keys) then raise exception 'Deux cases ont le même identifiant : %', k using errcode = '22023'; end if;
    keys := array_append(keys, k);
    if length(v_label) not between 1 and 80 then raise exception 'Libellé obligatoire (80 caractères au plus) pour la case %', k using errcode = '22023'; end if;
    if coalesce(f ->> 'type', '') not in ('texte', 'long', 'date', 'nombre', 'liste', 'case') then raise exception 'Type inconnu pour « % »', v_label using errcode = '22023'; end if;
    if f ? 'required' and jsonb_typeof(f -> 'required') <> 'boolean' then raise exception 'Obligatoire : oui ou non pour « % »', v_label using errcode = '22023'; end if;
    if f ? 'default' and f -> 'default' <> 'null'::jsonb and (jsonb_typeof(f -> 'default') <> 'string' or length(f ->> 'default') > 500) then
      raise exception 'Valeur par défaut invalide pour « % »', v_label using errcode = '22023';
    end if;
    if f ? 'hint' and f -> 'hint' <> 'null'::jsonb and (jsonb_typeof(f -> 'hint') <> 'string' or length(f ->> 'hint') > 200) then
      raise exception 'Aide invalide pour « % »', v_label using errcode = '22023';
    end if;
    if f ->> 'type' = 'liste' then
      if jsonb_typeof(f -> 'options') <> 'array' or jsonb_array_length(f -> 'options') = 0 or jsonb_array_length(f -> 'options') > 50 then
        raise exception 'La liste « % » doit proposer entre 1 et 50 choix', v_label using errcode = '22023';
      end if;
      for o in select * from jsonb_array_elements(f -> 'options') loop
        if jsonb_typeof(o) <> 'string' or length(trim(o #>> '{}')) not between 1 and 100 then raise exception 'Choix invalide dans la liste « % »', v_label using errcode = '22023'; end if;
      end loop;
    end if;
  end loop;

  if jsonb_typeof(p_mapping) <> 'object' then raise exception 'Correspondance invalide' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_mapping) loop
    if not k = any(p_tags) then raise exception 'Balise absente du document : %', k using errcode = '22023'; end if;
    case e ->> 'source'
      when 'champ' then if not (e ->> 'key') = any(keys) then raise exception 'La balise % est liée à une case qui n''existe plus', k using errcode = '22023'; end if;
      when 'auto' then if not (e ->> 'key') = any(private.docgen_auto_keys()) then raise exception 'Valeur automatique inconnue pour %', k using errcode = '22023'; end if;
      when 'fixe' then if jsonb_typeof(e -> 'value') <> 'string' or length(e ->> 'value') > 2000 then raise exception 'Valeur fixe invalide pour %', k using errcode = '22023'; end if;
      when 'ignorer' then null;
      else raise exception 'Source inconnue pour %', k using errcode = '22023';
    end case;
  end loop;
  -- Chaque case ajoutée doit être liée à au moins une balise du document.
  for f in select * from jsonb_array_elements(p_fields) loop
    if not exists (select 1 from jsonb_each(p_mapping) m where m.value ->> 'source' = 'champ' and m.value ->> 'key' = f ->> 'key') then
      raise exception 'La case « % » n''est liée à aucune balise du document', f ->> 'label' using errcode = '22023';
    end if;
  end loop;
end $$;

-- Création d'un modèle ou d'une nouvelle version. p_path null : même fichier
-- que la version précédente (seules les cases / la correspondance changent).
create or replace function public.doc_template_save(p_template uuid, p_name text, p_description text, p_path text, p_file_name text, p_sha256 text,
  p_tags text[], p_fields jsonb, p_mapping jsonb, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid := p_template; prev public.doc_template_versions; v_path text := p_path; v_file text := p_file_name; v_sha text := p_sha256;
  v_tags text[] := p_tags; v_id uuid; v_format text;
begin
  perform private.require_perm('docgen.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if v_tpl is not null then
    if not exists (select 1 from public.doc_templates where id = v_tpl) then raise exception 'Modèle introuvable' using errcode = 'P0002'; end if;
    select * into prev from public.doc_template_versions where template_id = v_tpl order by version desc limit 1;
  elsif coalesce(trim(p_name), '') = '' then
    raise exception 'Nom du modèle obligatoire' using errcode = '22023';
  end if;
  if v_path is null then
    if prev.id is null then raise exception 'Fichier modèle requis' using errcode = '22023'; end if;
    v_path := prev.path; v_file := prev.file_name; v_sha := prev.sha256; v_tags := prev.tags;
  else
    if v_path !~ '^modeles/[0-9a-f-]{36}\.(docx|odt|pdf)$' then raise exception 'Emplacement du fichier invalide' using errcode = '22023'; end if;
    if not exists (select 1 from storage.objects where bucket_id = 'doc-templates' and name = v_path) then
      raise exception 'Fichier modèle introuvable dans le stockage' using errcode = 'P0002';
    end if;
    if coalesce(v_sha, '') !~ '^[0-9a-f]{64}$' then raise exception 'Empreinte du fichier invalide' using errcode = '22023'; end if;
  end if;
  v_format := substring(v_path from '\.(docx|odt|pdf)$');
  if coalesce(array_length(v_tags, 1), 0) = 0 then raise exception 'Aucune balise détectée dans le document' using errcode = '22023'; end if;
  perform private.validate_docgen(v_tags, coalesce(p_fields, '[]'), coalesce(p_mapping, '{}'));
  if v_tpl is null then
    insert into public.doc_templates(name, description, created_by) values (trim(p_name), nullif(trim(coalesce(p_description, '')), ''), auth.uid()) returning id into v_tpl;
  else
    update public.doc_templates set name = coalesce(nullif(trim(coalesce(p_name, '')), ''), name),
      description = case when p_description is null then description else nullif(trim(p_description), '') end
    where id = v_tpl;
  end if;
  insert into public.doc_template_versions(template_id, version, format, path, file_name, sha256, tags, fields, mapping, reason, created_by)
  values (v_tpl, coalesce(prev.version, 0) + 1, v_format, v_path, coalesce(nullif(trim(v_file), ''), 'modele.' || v_format), v_sha, v_tags,
    coalesce(p_fields, '[]'), coalesce(p_mapping, '{}'), trim(p_reason), auth.uid())
  returning id into v_id;
  perform private.audit('doc_template_save', 'doc_templates', v_tpl::text, null,
    jsonb_build_object('version', coalesce(prev.version, 0) + 1, 'path', v_path, 'fields', p_fields, 'mapping', p_mapping), 'documents', p_reason);
  return v_id;
end $$;

create or replace function public.doc_template_archive(p_template uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('docgen.manage');
  update public.doc_templates set archived_at = case when p_archived then now() end where id = p_template;
  if not found then raise exception 'Modèle introuvable' using errcode = 'P0002'; end if;
  perform private.audit(case when p_archived then 'doc_template_archive' else 'doc_template_restore' end, 'doc_templates', p_template::text, null, null, 'documents');
end $$;

-- Génération : les valeurs sont contrôlées selon les cases de la version.
create or replace function public.doc_generate(p_version uuid, p_title text, p_values jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v public.doc_template_versions; t public.doc_templates; f jsonb; k text; val text; v_clean jsonb := '{}'; v_id uuid; v_label text;
begin
  perform private.require_perm('docgen.use');
  select * into v from public.doc_template_versions where id = p_version;
  select * into t from public.doc_templates where id = v.template_id;
  if v.id is null or t.archived_at is not null then raise exception 'Modèle introuvable ou archivé' using errcode = 'P0002'; end if;
  if v.version <> (select max(version) from public.doc_template_versions where template_id = t.id) then
    raise exception 'Le modèle a été modifié : rechargez la page' using errcode = '40001';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then raise exception 'Valeurs invalides' using errcode = '22023'; end if;
  for k in select jsonb_object_keys(p_values) loop
    if not exists (select 1 from jsonb_array_elements(v.fields) x where x ->> 'key' = k) then raise exception 'Case inconnue : %', k using errcode = '22023'; end if;
  end loop;
  for f in select * from jsonb_array_elements(v.fields) loop
    k := f ->> 'key'; v_label := f ->> 'label';
    val := nullif(trim(coalesce(p_values ->> k, '')), '');
    if val is null then
      if coalesce((f ->> 'required')::boolean, false) then raise exception 'Case obligatoire : %', v_label using errcode = '22023'; end if;
      continue;
    end if;
    if length(val) > 5000 then raise exception 'Texte trop long : %', v_label using errcode = '22023'; end if;
    case f ->> 'type'
      when 'date' then if val !~ '^\d{4}-\d{2}-\d{2}$' then raise exception 'Date invalide : %', v_label using errcode = '22023'; end if; perform val::date;
      when 'nombre' then if val !~ '^-?\d+([.,]\d+)?$' then raise exception 'Nombre attendu : %', v_label using errcode = '22023'; end if;
      when 'liste' then if not exists (select 1 from jsonb_array_elements_text(f -> 'options') o where o = val) then raise exception 'Choix non proposé pour %', v_label using errcode = '22023'; end if;
      when 'case' then if val not in ('oui', 'non') then raise exception 'Oui ou non attendu : %', v_label using errcode = '22023'; end if;
      else null;
    end case;
    v_clean := v_clean || jsonb_build_object(k, val);
  end loop;
  insert into public.generated_documents(ref, template_id, version_id, title, values, created_by, created_by_name)
  values (private.new_ref('DOC'), t.id, v.id, coalesce(nullif(trim(coalesce(p_title, '')), ''), t.name), v_clean, auth.uid(), private.actor_name())
  returning id into v_id;
  perform private.audit('doc_generate', 'generated_documents', v_id::text, null, jsonb_build_object('template', t.id, 'version', v.version), 'documents');
  return v_id;
end $$;

-- Retrait d'un document généré (auteur ou gestionnaire) : masqué, conservé.
create or replace function public.doc_generated_delete(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.generated_documents;
begin
  select * into d from public.generated_documents where id = p_id;
  if d.id is null or d.deleted_at is not null then raise exception 'Document introuvable' using errcode = 'P0002'; end if;
  if not (d.created_by = auth.uid() and private.has_perm('docgen.use')) and not private.has_perm('docgen.manage') then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  update public.generated_documents set deleted_at = now(), deleted_by_name = private.actor_name(), deleted_reason = nullif(trim(coalesce(p_reason, '')), '') where id = p_id;
  perform private.audit('doc_generated_delete', 'generated_documents', p_id::text, null, null, 'documents', p_reason);
end $$;

-- -----------------------------------------------------------------------------
-- Accès
-- -----------------------------------------------------------------------------
alter table public.doc_templates enable row level security;
alter table public.doc_template_versions enable row level security;
alter table public.generated_documents enable row level security;
revoke all on public.doc_templates, public.doc_template_versions, public.generated_documents from anon, authenticated;
grant select on public.doc_templates, public.doc_template_versions, public.generated_documents to authenticated;
create policy dt_read on public.doc_templates for select to authenticated using (private.has_any_perm(array['docgen.use', 'docgen.manage']));
create policy dtv_read on public.doc_template_versions for select to authenticated using (private.has_any_perm(array['docgen.use', 'docgen.manage']));
create policy gd_read on public.generated_documents for select to authenticated
  using (deleted_at is null and ((created_by = auth.uid() and private.has_perm('docgen.use')) or private.has_perm('docgen.manage')));

create policy doc_templates_read on storage.objects for select to authenticated
  using (bucket_id = 'doc-templates' and private.has_any_perm(array['docgen.use', 'docgen.manage']));
create policy doc_templates_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'doc-templates' and private.has_perm('docgen.manage') and name ~ '^modeles/[0-9a-f-]{36}\.(docx|odt|pdf)$');

grant execute on function public.doc_template_save(uuid, text, text, text, text, text, text[], jsonb, jsonb, text),
  public.doc_template_archive(uuid, boolean), public.doc_generate(uuid, text, jsonb), public.doc_generated_delete(uuid, text) to authenticated;
