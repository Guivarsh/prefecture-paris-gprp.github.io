-- =============================================================================
-- 0016 — Modèles de contrat fournis en fichier (Word .docx, OpenDocument .odt,
-- PDF à champs de formulaire). Chaque modèle est versionné : fichier figé
-- (empreinte SHA-256), correspondance balise → information du contrat, valeurs
-- par défaut du formulaire de création. Un contrat garde l'instantané exact
-- (fichier + correspondance) : sa signature porte sur ce document précis.
-- =============================================================================
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('contract-templates', 'contract-templates', false, 10485760, array['application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text'])
on conflict (id) do update set public = false, allowed_mime_types = excluded.allowed_mime_types;
-- Archives des contrats remplis (Word / odt) à côté des PDF.
update storage.buckets set allowed_mime_types = array['application/pdf', 'image/png', 'image/jpeg',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.oasis.opendocument.text']
where id = 'hr-files';

create table public.contract_file_templates (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) between 1 and 120),
  archived_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger contract_file_templates_nodelete before delete on public.contract_file_templates for each row execute function private.forbid_delete();

create table public.contract_file_template_versions (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references public.contract_file_templates(id),
  version int not null,
  format text not null check (format in ('docx', 'odt', 'pdf')),
  path text not null,
  file_name text not null,
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tags text[] not null,
  mapping jsonb not null,
  defaults jsonb not null default '{}'::jsonb,
  reason text not null,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (template_id, version)
);
create trigger cftv_nodelete before delete on public.contract_file_template_versions for each row execute function private.forbid_delete();
create trigger cftv_noupdate before update on public.contract_file_template_versions for each row execute function private.forbid_update();

-- Champs saisissables d'un contrat (+ saisies libres x_… définies par un modèle).
create or replace function private.validate_contract_data(d jsonb)
returns jsonb language plpgsql immutable as $$
declare k text; allowed text[] := array['nom', 'type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires',
  'priseFonctions', 'fin', 'adresse', 'naissance', 'discordId', 'email', 'telephone', 'byNom', 'objet'];
begin
  for k in select jsonb_object_keys(d) loop
    if not (k = any(allowed) or k ~ '^x_[a-z0-9_]{1,40}$') then raise exception 'Champ de contrat inconnu : %', k using errcode = '22023'; end if;
    if k ~ '^x_' and length(d ->> k) > 2000 then raise exception 'Valeur trop longue : %', k using errcode = '22023'; end if;
  end loop;
  if coalesce(trim(d ->> 'nom'), '') = '' or coalesce(trim(d ->> 'poste'), '') = '' or coalesce(trim(d ->> 'type'), '') = '' then
    raise exception 'Nom, poste et type de contrat sont obligatoires' using errcode = '22023';
  end if;
  if d ? 'taux' and (d ->> 'taux') is not null and (d ->> 'taux')::numeric < 0 then raise exception 'Taux invalide' using errcode = '22023'; end if;
  if d ? 'heures' and (d ->> 'heures') is not null and ((d ->> 'heures')::numeric < 0 or (d ->> 'heures')::numeric > 168) then
    raise exception 'Nombre d''heures invalide' using errcode = '22023';
  end if;
  return d;
end $$;

-- Informations disponibles pour une balise (données, champs du modèle, document).
create or replace function private.contract_source_keys()
returns text[] language sql immutable as $$
  select array['nom', 'naissance', 'adresse', 'discordId', 'email', 'telephone', 'type', 'poste', 'service', 'superieur', 'taux', 'heures',
    'essai', 'horaires', 'priseFonctions', 'fin', 'objet', 'denomination', 'representant', 'qualite', 'fonction', 'byNom', 'lieu', 'ville',
    'duree', 'versement', 'equipements', 'exemplaires', 'renouvellement', 'ref', 'version', 'titre', 'empreinte',
    'signatureAgent', 'dateSignatureAgent', 'signaturePrefecture', 'qualiteSignataire', 'dateSignaturePrefecture']
$$;

create or replace function private.validate_file_mapping(p_tags text[], p_mapping jsonb, p_defaults jsonb)
returns void language plpgsql immutable as $$
declare k text; e jsonb; editable text[] := array['type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires', 'priseFonctions', 'fin', 'objet'];
  saisies text[] := '{}';
begin
  if jsonb_typeof(p_mapping) <> 'object' then raise exception 'Correspondance invalide' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_mapping) loop
    if not k = any(p_tags) then raise exception 'Balise absente du document : %', k using errcode = '22023'; end if;
    case e ->> 'source'
      when 'champ' then if not (e ->> 'key') = any(private.contract_source_keys()) then raise exception 'Information inconnue pour %', k using errcode = '22023'; end if;
      when 'saisie' then
        if coalesce(e ->> 'key', '') !~ '^x_[a-z0-9_]{1,40}$' or coalesce(trim(e ->> 'label'), '') = '' then raise exception 'Saisie libre invalide pour %', k using errcode = '22023'; end if;
        saisies := array_append(saisies, e ->> 'key');
      when 'fixe' then if jsonb_typeof(e -> 'value') <> 'string' or length(e ->> 'value') > 2000 then raise exception 'Valeur fixe invalide pour %', k using errcode = '22023'; end if;
      when 'ignorer' then null;
      else raise exception 'Source inconnue pour %', k using errcode = '22023';
    end case;
  end loop;
  if jsonb_typeof(p_defaults) <> 'object' then raise exception 'Valeurs par défaut invalides' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_defaults) loop
    if not (k = any(editable) or k = any(saisies)) then raise exception 'Valeur par défaut non modifiable : %', k using errcode = '22023'; end if;
    if jsonb_typeof(e) not in ('string', 'number') then raise exception 'Valeur par défaut invalide : %', k using errcode = '22023'; end if;
  end loop;
end $$;

-- Création d'un modèle ou d'une nouvelle version. p_path null : même fichier
-- que la version précédente (seules la correspondance / les valeurs changent).
create or replace function public.contract_file_template_save(p_template uuid, p_name text, p_path text, p_file_name text, p_sha256 text,
  p_tags text[], p_mapping jsonb, p_defaults jsonb, p_reason text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_tpl uuid := p_template; prev public.contract_file_template_versions; v_format text; v_path text := p_path; v_file text := p_file_name;
  v_sha text := p_sha256; v_tags text[] := p_tags; v_id uuid;
begin
  perform private.require_perm('rh.contracts');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if v_tpl is not null then
    if not exists (select 1 from public.contract_file_templates where id = v_tpl) then raise exception 'Modèle introuvable' using errcode = 'P0002'; end if;
    select * into prev from public.contract_file_template_versions where template_id = v_tpl order by version desc limit 1;
  end if;
  if v_path is null then
    if prev.id is null then raise exception 'Fichier modèle requis' using errcode = '22023'; end if;
    v_path := prev.path; v_file := prev.file_name; v_sha := prev.sha256; v_tags := prev.tags;
  else
    if v_path !~ '^modeles/[0-9a-f-]{36}\.(docx|odt|pdf)$' then raise exception 'Emplacement du fichier invalide' using errcode = '22023'; end if;
    if not exists (select 1 from storage.objects where bucket_id = 'contract-templates' and name = v_path) then
      raise exception 'Fichier modèle introuvable dans le stockage' using errcode = 'P0002';
    end if;
    if coalesce(v_sha, '') !~ '^[0-9a-f]{64}$' then raise exception 'Empreinte du fichier invalide' using errcode = '22023'; end if;
  end if;
  v_format := substring(v_path from '\.(docx|odt|pdf)$');
  if coalesce(array_length(v_tags, 1), 0) = 0 then raise exception 'Aucune balise ni aucun champ détecté dans le document' using errcode = '22023'; end if;
  perform private.validate_file_mapping(v_tags, coalesce(p_mapping, '{}'), coalesce(p_defaults, '{}'));
  if v_tpl is null then
    insert into public.contract_file_templates(name, created_by) values (trim(p_name), auth.uid()) returning id into v_tpl;
  elsif p_name is not null and trim(p_name) <> '' then
    update public.contract_file_templates set name = trim(p_name) where id = v_tpl;
  end if;
  insert into public.contract_file_template_versions(template_id, version, format, path, file_name, sha256, tags, mapping, defaults, reason, created_by)
  values (v_tpl, coalesce(prev.version, 0) + 1, v_format, v_path, coalesce(nullif(trim(v_file), ''), 'modele.' || v_format), v_sha, v_tags,
    coalesce(p_mapping, '{}'), coalesce(p_defaults, '{}'), p_reason, auth.uid())
  returning id into v_id;
  perform private.audit('contract_file_template_save', 'contract_file_templates', v_tpl::text, null,
    jsonb_build_object('version', coalesce(prev.version, 0) + 1, 'path', v_path, 'mapping', p_mapping, 'defaults', p_defaults), 'rh', p_reason);
  return v_id;
end $$;

create or replace function public.contract_file_template_archive(p_template uuid, p_archived boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('rh.contracts');
  update public.contract_file_templates set archived_at = case when p_archived then now() end where id = p_template;
  if not found then raise exception 'Modèle introuvable' using errcode = 'P0002'; end if;
  perform private.audit(case when p_archived then 'contract_file_template_archive' else 'contract_file_template_restore' end,
    'contract_file_templates', p_template::text, null, null, 'rh');
end $$;

create or replace function private.file_template_snapshot(p_version uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('version_id', v.id, 'name', t.name, 'format', v.format, 'path', v.path, 'sha256', v.sha256, 'mapping', v.mapping)
  from public.contract_file_template_versions v join public.contract_file_templates t on t.id = v.template_id
  where v.id = p_version and t.archived_at is null
$$;

-- Création : modèle intégré (articles) ou modèle fichier choisi.
drop function public.contract_create(uuid, jsonb, text, uuid, boolean);
create or replace function public.contract_create(p_agent uuid, p_data jsonb, p_kind text default 'contrat',
  p_parent uuid default null, p_requires_countersign boolean default true, p_file_template uuid default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare t public.contract_template_versions := private.current_contract_template(); v_id uuid; v_data jsonb; v_tpl jsonb; v_file jsonb;
begin
  perform private.require_perm('rh.contracts');
  if not exists (select 1 from public.agents where id = p_agent) then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  if p_kind <> 'contrat' then
    if not exists (select 1 from public.contracts where id = p_parent and agent_id = p_agent and status = 'signe') then
      raise exception 'Un avenant ou un renouvellement se rattache à un contrat signé du même agent' using errcode = '22023';
    end if;
  end if;
  v_data := private.validate_contract_data(p_data);
  v_tpl := jsonb_build_object('fields', t.fields, 'articles', t.articles);
  if p_file_template is not null then
    v_file := private.file_template_snapshot(p_file_template);
    if v_file is null then raise exception 'Modèle fichier introuvable ou archivé' using errcode = 'P0002'; end if;
    v_tpl := v_tpl || jsonb_build_object('file', v_file);
  end if;
  insert into public.contracts(ref, agent_id, kind, parent_id, requires_countersign, created_by)
  values (private.new_ref('CT'), p_agent, p_kind, case when p_kind = 'contrat' then null else p_parent end,
          coalesce(p_requires_countersign, true), auth.uid())
  returning id into v_id;
  insert into public.contract_versions(contract_id, version, data, template, template_version, content_hash, created_by)
  values (v_id, 1, v_data, v_tpl, t.version, private.contract_hash(v_data, v_tpl), auth.uid());
  perform private.audit('contract_create', 'contracts', v_id::text, null,
    jsonb_build_object('agent', p_agent, 'kind', p_kind, 'file_template', p_file_template), 'rh');
  return v_id;
end $$;

-- Pré-remplissage : fiche agent + valeurs par défaut du modèle choisi
-- (l'identité de l'agent n'est jamais remplacée par une valeur par défaut).
drop function public.contract_prefill(uuid);
create or replace function public.contract_prefill(p_agent uuid, p_file_template uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.agents; t public.contract_template_versions := private.current_contract_template();
  r public.pay_rule_versions := private.current_pay_rules(); v_rate jsonb; v_grade text; v_service text; v_sup text; v_base jsonb; v_defaults jsonb := '{}';
begin
  perform private.require_perm('rh.contracts');
  select * into a from public.agents where id = p_agent;
  if a.id is null then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  v_rate := private.agent_rate(p_agent, r.params);
  select name into v_grade from public.grades where id = a.grade_id;
  select name into v_service from public.services where id = a.service_id;
  select first_name || ' ' || upper(last_name) into v_sup from public.agents where id = a.superior_id;
  if p_file_template is not null then
    select defaults into v_defaults from public.contract_file_template_versions where id = p_file_template;
  end if;
  v_base := jsonb_strip_nulls(jsonb_build_object(
    'poste', coalesce(a.position, v_grade), 'service', v_service, 'superieur', v_sup,
    'priseFonctions', coalesce(a.start_date, a.arrival_date, current_date), 'type', 'CDI',
    'taux', (v_rate ->> 'taux')::numeric, 'heures', (r.params ->> 'plafondHeures')::numeric,
    'horaires', coalesce(t.fields ->> 'horaires', '21H – 23H'), 'essai', t.fields ->> 'essai'))
    || coalesce(t.fields -> '__defaults', '{}'::jsonb) || coalesce(v_defaults, '{}'::jsonb);
  return v_base || jsonb_strip_nulls(jsonb_build_object('nom', a.first_name || ' ' || upper(a.last_name), 'discordId', a.discord_id,
      'naissance', a.birth_date, 'adresse', a.address, 'email', a.email, 'telephone', a.phone))
    || jsonb_build_object('_tauxSource', case when v_defaults ? 'taux' then 'modele' else v_rate ->> 'source' end);
end $$;

-- -----------------------------------------------------------------------------
-- Accès : RH ; l'agent lit le fichier modèle de ses propres contrats présentés.
-- -----------------------------------------------------------------------------
create or replace function private.can_read_contract_template_file(p_name text)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign'])
      or exists (select 1 from public.contract_versions v where v.template -> 'file' ->> 'path' = p_name
                 and v.sent_at is not null and private.is_contract_agent(v.contract_id))
$$;
create policy contract_templates_read on storage.objects for select to authenticated
  using (bucket_id = 'contract-templates' and private.can_read_contract_template_file(name));
create policy contract_templates_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'contract-templates' and private.has_perm('rh.contracts') and name ~ '^modeles/[0-9a-f-]{36}\.(docx|odt|pdf)$');

alter table public.contract_file_templates enable row level security;
alter table public.contract_file_template_versions enable row level security;
revoke all on public.contract_file_templates, public.contract_file_template_versions from anon, authenticated;
grant select on public.contract_file_templates, public.contract_file_template_versions to authenticated;
create policy cft_read on public.contract_file_templates for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.contracts']));
create policy cftv_read on public.contract_file_template_versions for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.contracts']));

grant execute on function public.contract_file_template_save(uuid, text, text, text, text, text[], jsonb, jsonb, text),
  public.contract_file_template_archive(uuid, boolean), public.contract_create(uuid, jsonb, text, uuid, boolean, uuid),
  public.contract_prefill(uuid, uuid) to authenticated;
