-- =============================================================================
-- 0008 — Contrats de travail (§9).
--
-- * Modèle versionné : les 15 champs de la sauvegarde (rh.modeleContrat) +
--   les articles du contrat, rédigés avec des variables {{champ}}. La
--   sauvegarde ne contient PAS le texte des articles : un texte de départ
--   neutre est fourni et reste modifiable dans le site.
-- * Chaque contrat garde l'INSTANTANÉ du modèle utilisé.
-- * Circuit : brouillon → à signer (version figée, empreinte SHA-256) →
--   signé par l'agent → contre-signé par la Préfecture → signé.
-- * Une version présentée n'est jamais modifiée : toute correction crée une
--   nouvelle version ; un contrat signé ne se corrige que par avenant.
-- * Signatures internes au jeu de rôle, sans valeur juridique réelle.
-- =============================================================================

create table public.contract_template_versions (
  id uuid primary key default gen_random_uuid(),
  version int not null unique,
  fields jsonb not null,
  articles jsonb not null,
  reason text not null,
  source text not null default 'admin' check (source in ('admin', 'import')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (jsonb_typeof(articles) = 'array' and jsonb_array_length(articles) > 0)
);

-- Version 1 : champs exacts de la sauvegarde + texte de départ (modifiable).
insert into public.contract_template_versions(version, fields, articles, reason, source) values (1,
$f${"lieu": "La préfecture de Paris", "byNom": "Préfet de police | Maël BERGERON", "duree": "Temps Plein", "essai": "Une semaine",
 "ville": "Paris", "qualite": "Directeur des Ressources Humaines", "fonction": "Secrétaire général", "horaires": "21H – 23H",
 "signature": "", "versement": "Dimanche de chaque semaine", "equipements": "Badge\nTablette", "exemplaires": "triple exemplaire",
 "denomination": "Maël Bergeron | Préfet de police de Paris, Préfet de la zone de Défense et de Sécurité de Paris",
 "representant": "Mathys Marquina", "renouvellement": "réussite dans l’emploi"}$f$::jsonb,
$a$[
 {"titre": "Entre les soussignés", "texte": "{{denomination}}, représentée par {{representant}}, en qualité de {{qualite}}, ci-après « l’employeur »,\net {{nom}}, né(e) le {{naissance}}, demeurant {{adresse}}, identifiant Discord {{discordId}}, ci-après « l’agent »,\nil a été convenu ce qui suit."},
 {"titre": "Article 1 — Engagement", "texte": "L’agent est engagé par contrat {{type}} en qualité de {{poste}}, au sein du service {{service}}, sous l’autorité de {{superieur}}. La prise de fonctions intervient le {{priseFonctions}}."},
 {"titre": "Article 2 — Durée et période d’essai", "texte": "Le contrat est conclu à {{duree}}{{finTexte}}. Il comporte une période d’essai de {{essai}}, renouvelable en cas de {{renouvellement}}."},
 {"titre": "Article 3 — Horaires", "texte": "L’agent exerce ses fonctions selon les horaires suivants : {{horaires}}, pour un volume de {{heures}} heures par semaine."},
 {"titre": "Article 4 — Rémunération", "texte": "L’agent perçoit une rémunération de {{taux}} € par heure de service validée. Le versement intervient le {{versement}}."},
 {"titre": "Article 5 — Équipements", "texte": "Les équipements suivants sont remis à l’agent pour l’exercice de ses fonctions et restent la propriété de l’employeur : {{equipements}}."},
 {"titre": "Article 6 — Dispositions finales", "texte": "Fait à {{ville}}, au sein de {{lieu}}, en {{exemplaires}}. Document interne au jeu de rôle, sans valeur juridique réelle."}
]$a$::jsonb,
'Champs de la sauvegarde (rh.modeleContrat) ; texte des articles de départ à adapter', 'import');

create table public.contracts (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  agent_id uuid not null references public.agents(id),
  kind text not null default 'contrat' check (kind in ('contrat', 'avenant', 'renouvellement')),
  parent_id uuid references public.contracts(id),
  status text not null default 'brouillon' check (status in ('brouillon', 'a_signer', 'signe_agent', 'signe', 'annule')),
  requires_countersign boolean not null default true,
  current_version int not null default 1,
  cancel_reason text,
  signed_pdf_path text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (kind = 'contrat' or parent_id is not null)
);
create index contracts_agent_idx on public.contracts(agent_id);
create trigger contracts_touch before update on public.contracts for each row execute function private.touch_updated_at();
create trigger contracts_nodelete before delete on public.contracts for each row execute function private.forbid_delete();

create table public.contract_versions (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id),
  version int not null,
  data jsonb not null,
  template jsonb not null,
  template_version int not null,
  content_hash text not null,
  sent_at timestamptz,
  revision_reason text,
  pdf_path text,
  pdf_status text not null default 'pending' check (pdf_status in ('pending', 'generated', 'failed')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (contract_id, version)
);
create trigger contract_versions_nodelete before delete on public.contract_versions for each row execute function private.forbid_delete();

create table public.contract_signatures (
  id uuid primary key default gen_random_uuid(),
  contract_id uuid not null references public.contracts(id),
  version_id uuid not null references public.contract_versions(id),
  role text not null check (role in ('agent', 'prefecture')),
  signer_id uuid references public.profiles(id),
  discord_id text not null,
  rp_name text not null,
  signer_quality text,
  content_hash text not null,
  signed_at timestamptz not null default now(),
  legacy boolean not null default false,
  unique (version_id, role)
);
create trigger contract_signatures_nodelete before delete on public.contract_signatures for each row execute function private.forbid_delete();
create or replace function private.forbid_update()
returns trigger language plpgsql as $$
begin
  raise exception 'Modification interdite sur % : enregistrement définitif', tg_table_name using errcode = '42501';
end $$;
create trigger contract_signatures_noupdate before update on public.contract_signatures for each row execute function private.forbid_update();

-- Une version présentée (sent_at) est figée ; seuls les champs PDF évoluent.
create or replace function private.protect_contract_version()
returns trigger language plpgsql as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if old.sent_at is not null and (to_jsonb(new) - array['pdf_path', 'pdf_status']) is distinct from (to_jsonb(old) - array['pdf_path', 'pdf_status']) then
    raise exception 'Une version présentée à la signature est figée : créer une nouvelle version' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger contract_versions_protect before update on public.contract_versions for each row execute function private.protect_contract_version();

-- Empreinte canonique (jsonb normalise l'ordre des clés).
create or replace function private.contract_hash(p_data jsonb, p_template jsonb)
returns text language sql immutable as $$
  select encode(sha256(convert_to(jsonb_build_object('data', p_data, 'template', p_template)::text, 'UTF8')), 'hex')
$$;

create or replace function private.current_contract_template()
returns public.contract_template_versions language sql stable security definer
set search_path = '' as $$
  select * from public.contract_template_versions order by version desc limit 1
$$;

create or replace function private.validate_contract_data(d jsonb)
returns jsonb language plpgsql immutable as $$
declare k text; allowed text[] := array['nom', 'type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires',
  'priseFonctions', 'fin', 'adresse', 'naissance', 'discordId', 'email', 'telephone', 'byNom', 'objet'];
begin
  for k in select jsonb_object_keys(d) loop
    if not k = any(allowed) then raise exception 'Champ de contrat inconnu : %', k using errcode = '22023'; end if;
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

create or replace function private.is_contract_agent(p_contract uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (select 1 from public.contracts c join public.agents a on a.id = c.agent_id
                 join public.profiles p on p.discord_id = a.discord_id
                 where c.id = p_contract and p.id = auth.uid() and p.status = 'approved')
$$;

create or replace function private.notify_contract_agent(p_contract uuid, p_title text, p_priority text default 'high')
returns void language plpgsql security definer
set search_path = '' as $$
declare v uuid;
begin
  select p.id into v from public.contracts c join public.agents a on a.id = c.agent_id
    join public.profiles p on p.discord_id = a.discord_id where c.id = p_contract;
  if v is not null then perform private.notify(v, 'contrats', p_title, null, '/mes-contrats/' || p_contract, p_priority, 'contracts', p_contract::text); end if;
end $$;

-- -----------------------------------------------------------------------------
-- RPC
-- -----------------------------------------------------------------------------
create or replace function public.contract_create(p_agent uuid, p_data jsonb, p_kind text default 'contrat',
  p_parent uuid default null, p_requires_countersign boolean default true)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare t public.contract_template_versions := private.current_contract_template(); v_id uuid; v_data jsonb; v_tpl jsonb;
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
  insert into public.contracts(ref, agent_id, kind, parent_id, requires_countersign, created_by)
  values (private.new_ref('CT'), p_agent, p_kind, case when p_kind = 'contrat' then null else p_parent end,
          coalesce(p_requires_countersign, true), auth.uid())
  returning id into v_id;
  insert into public.contract_versions(contract_id, version, data, template, template_version, content_hash, created_by)
  values (v_id, 1, v_data, v_tpl, t.version, private.contract_hash(v_data, v_tpl), auth.uid());
  perform private.audit('contract_create', 'contracts', v_id::text, null, jsonb_build_object('agent', p_agent, 'kind', p_kind), 'rh');
  return v_id;
end $$;

create or replace function public.contract_update_draft(p_contract uuid, p_data jsonb)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_data jsonb := private.validate_contract_data(p_data); v_tpl jsonb;
begin
  perform private.require_perm('rh.contracts');
  if not exists (select 1 from public.contracts where id = p_contract and status = 'brouillon') then
    raise exception 'Seul un brouillon peut être modifié directement' using errcode = '22023';
  end if;
  select template into v_tpl from public.contract_versions where contract_id = p_contract and version = 1;
  update public.contract_versions set data = v_data, content_hash = private.contract_hash(v_data, v_tpl)
  where contract_id = p_contract and version = 1;
  perform private.audit('contract_draft_update', 'contracts', p_contract::text, null, v_data, 'rh');
end $$;

create or replace function public.contract_send(p_contract uuid)
returns void language plpgsql security definer
set search_path = '' as $$
declare c public.contracts;
begin
  perform private.require_perm('rh.contracts');
  select * into c from public.contracts where id = p_contract for update;
  if c.status is distinct from 'brouillon' then raise exception 'Seul un brouillon peut être envoyé à la signature' using errcode = '22023'; end if;
  update public.contract_versions set sent_at = now() where contract_id = p_contract and version = c.current_version;
  update public.contracts set status = 'a_signer' where id = p_contract;
  perform private.audit('contract_send', 'contracts', p_contract::text, null, null, 'rh');
  perform private.notify_contract_agent(p_contract, 'Un document est à lire et à signer : ' || c.ref);
end $$;

-- Correction avant signature de l'agent : nouvelle version, l'ancienne est conservée.
create or replace function public.contract_revise(p_contract uuid, p_data jsonb, p_reason text)
returns int language plpgsql security definer
set search_path = '' as $$
declare c public.contracts; v_data jsonb := private.validate_contract_data(p_data); v_tpl jsonb; v_next int;
begin
  perform private.require_perm('rh.contracts');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de la correction obligatoire' using errcode = '22023'; end if;
  select * into c from public.contracts where id = p_contract for update;
  if c.status is distinct from 'a_signer' then
    raise exception 'Correction impossible : le contrat est signé ou n''est pas en attente de signature (utiliser un avenant)' using errcode = '22023';
  end if;
  select template into v_tpl from public.contract_versions where contract_id = p_contract and version = c.current_version;
  v_next := c.current_version + 1;
  insert into public.contract_versions(contract_id, version, data, template, template_version, content_hash, sent_at, revision_reason, created_by)
  select p_contract, v_next, v_data, v_tpl, template_version, private.contract_hash(v_data, v_tpl), now(), p_reason, auth.uid()
  from public.contract_versions where contract_id = p_contract and version = c.current_version;
  update public.contracts set current_version = v_next where id = p_contract;
  perform private.audit('contract_revise', 'contracts', p_contract::text, null, jsonb_build_object('version', v_next), 'rh', p_reason);
  perform private.notify_contract_agent(p_contract, 'Nouvelle version de ' || c.ref || ' à lire et signer');
  return v_next;
end $$;

-- Signature par le destinataire authentifié, pour la version exacte présentée.
create or replace function public.contract_sign(p_contract uuid, p_version uuid, p_hash text)
returns void language plpgsql security definer
set search_path = '' as $$
declare c public.contracts; v public.contract_versions; p public.profiles;
begin
  if not private.is_contract_agent(p_contract) then
    raise exception 'Seul le destinataire du contrat peut le signer' using errcode = '42501';
  end if;
  select * into c from public.contracts where id = p_contract for update;
  if c.status <> 'a_signer' then raise exception 'Ce contrat n''est pas en attente de votre signature' using errcode = '22023'; end if;
  select * into v from public.contract_versions where id = p_version and contract_id = p_contract;
  if v.id is null or v.version <> c.current_version then
    raise exception 'Cette version n''est plus la version en vigueur : relisez la dernière version' using errcode = '22023';
  end if;
  if v.content_hash <> p_hash then raise exception 'Le document a changé depuis votre lecture : relisez-le avant de signer' using errcode = '22023'; end if;
  select * into p from public.profiles where id = auth.uid();
  insert into public.contract_signatures(contract_id, version_id, role, signer_id, discord_id, rp_name, signer_quality, content_hash)
  values (p_contract, p_version, 'agent', p.id, p.discord_id, coalesce(p.rp_name, p.discord_username), 'Agent', p_hash);
  update public.contracts set status = case when requires_countersign then 'signe_agent' else 'signe' end where id = p_contract;
  perform private.audit('contract_sign_agent', 'contracts', p_contract::text, null, jsonb_build_object('version', v.version, 'hash', p_hash), 'rh');
  if c.requires_countersign then
    perform private.notify_perm('rh.countersign', 'contrats', c.ref || ' signé par l''agent : contre-signature attendue', null,
      '/rh/contrats/' || p_contract, 'high', 'contracts', p_contract::text, 'countersign-' || p_version);
  else
    update public.contract_versions set pdf_status = 'pending' where id = p_version;
    perform private.notify_perm('rh.contracts', 'contrats', c.ref || ' signé', null, '/rh/contrats/' || p_contract, 'normal', 'contracts', p_contract::text, 'signed-' || p_version);
  end if;
end $$;

create or replace function public.contract_countersign(p_contract uuid, p_version uuid, p_hash text, p_quality text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare c public.contracts; v public.contract_versions; p public.profiles;
begin
  perform private.require_perm('rh.countersign');
  if private.is_contract_agent(p_contract) then raise exception 'Un agent ne peut pas contre-signer son propre contrat' using errcode = '42501'; end if;
  select * into c from public.contracts where id = p_contract for update;
  if c.status <> 'signe_agent' then raise exception 'La contre-signature intervient après la signature de l''agent' using errcode = '22023'; end if;
  select * into v from public.contract_versions where id = p_version and contract_id = p_contract and version = c.current_version;
  if v.id is null or v.content_hash <> p_hash then raise exception 'Version ou empreinte incorrecte' using errcode = '22023'; end if;
  select * into p from public.profiles where id = auth.uid();
  insert into public.contract_signatures(contract_id, version_id, role, signer_id, discord_id, rp_name, signer_quality, content_hash)
  values (p_contract, p_version, 'prefecture', p.id, p.discord_id, coalesce(p.rp_name, p.discord_username),
          coalesce(nullif(trim(p_quality), ''), 'Pour la Préfecture de Police'), p_hash);
  update public.contracts set status = 'signe' where id = p_contract;
  -- Le PDF final (avec signatures) sera régénéré et archivé.
  update public.contract_versions set pdf_status = 'pending' where id = p_version;
  perform private.audit('contract_countersign', 'contracts', p_contract::text, null, jsonb_build_object('version', v.version), 'rh');
  perform private.notify_contract_agent(p_contract, 'Votre contrat ' || c.ref || ' est finalisé', 'normal');
  perform private.notify_perm('rh.contracts', 'contrats', c.ref || ' finalisé et archivé', null, '/rh/contrats/' || p_contract,
    'normal', 'contracts', p_contract::text, 'final-' || p_version);
end $$;

create or replace function public.contract_cancel(p_contract uuid, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
declare c public.contracts;
begin
  perform private.require_perm('rh.contracts');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into c from public.contracts where id = p_contract for update;
  if c.status in ('signe', 'annule') then raise exception 'Un contrat signé ou annulé ne peut pas être annulé (utiliser un avenant)' using errcode = '22023'; end if;
  update public.contracts set status = 'annule', cancel_reason = p_reason where id = p_contract;
  perform private.audit('contract_cancel', 'contracts', p_contract::text, null, null, 'rh', p_reason);
  if c.status <> 'brouillon' then perform private.notify_contract_agent(p_contract, 'Le document ' || c.ref || ' a été annulé', 'normal'); end if;
end $$;

create or replace function public.contract_template_publish(p_fields jsonb, p_articles jsonb, p_reason text)
returns int language plpgsql security definer
set search_path = '' as $$
declare v int; cur public.contract_template_versions := private.current_contract_template(); a jsonb;
  k text; required text[] := array['lieu', 'byNom', 'duree', 'essai', 'ville', 'qualite', 'fonction', 'horaires', 'signature',
    'versement', 'equipements', 'exemplaires', 'denomination', 'representant', 'renouvellement'];
begin
  perform private.require_perm('rh.contracts');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  foreach k in array required loop
    if not p_fields ? k then raise exception 'Champ du modèle manquant : % (aucun champ existant ne doit être perdu)', k using errcode = '22023'; end if;
  end loop;
  if jsonb_typeof(p_articles) <> 'array' or jsonb_array_length(p_articles) = 0 then raise exception 'Au moins un article est requis' using errcode = '22023'; end if;
  for a in select * from jsonb_array_elements(p_articles) loop
    if coalesce(trim(a ->> 'titre'), '') = '' or coalesce(trim(a ->> 'texte'), '') = '' then
      raise exception 'Chaque article doit avoir un titre et un texte' using errcode = '22023';
    end if;
  end loop;
  if p_fields = cur.fields and p_articles = cur.articles then raise exception 'Aucune modification' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v from public.contract_template_versions;
  insert into public.contract_template_versions(version, fields, articles, reason, created_by) values (v, p_fields, p_articles, p_reason, auth.uid());
  perform private.audit('contract_template_publish', 'contract_template_versions', v::text,
    jsonb_build_object('fields', cur.fields, 'articles', cur.articles), jsonb_build_object('fields', p_fields, 'articles', p_articles), 'rh', p_reason);
  return v;
end $$;

-- File de génération des PDF (Edge Function generate-documents).
create or replace function public.contract_pdf_pending(p_limit int default 10)
returns table (version_id uuid, contract_id uuid, ref text, kind text, status text, agent_id uuid, version int, data jsonb,
               template jsonb, content_hash text, signatures jsonb)
language sql stable security definer set search_path = '' as $$
  select v.id, c.id, c.ref, c.kind, c.status, c.agent_id, v.version, v.data, v.template, v.content_hash,
    coalesce((select jsonb_agg(to_jsonb(s) - 'signer_id') from public.contract_signatures s where s.version_id = v.id), '[]'::jsonb)
  from public.contract_versions v join public.contracts c on c.id = v.contract_id
  where v.pdf_status in ('pending', 'failed') and v.sent_at is not null and c.status <> 'annule'
  order by v.created_at limit p_limit
$$;
create or replace function public.contract_pdf_result(p_version uuid, p_path text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.contract_versions set pdf_status = case when p_error is null then 'generated' else 'failed' end,
    pdf_path = coalesce(p_path, pdf_path) where id = p_version;
  if p_error is null then
    update public.contracts c set signed_pdf_path = p_path from public.contract_versions v
    where v.id = p_version and c.id = v.contract_id and c.status = 'signe' and c.current_version = v.version;
  end if;
end $$;
revoke all on function public.contract_pdf_pending(int), public.contract_pdf_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.contract_pdf_pending(int), public.contract_pdf_result(uuid, text, text) to service_role;

-- Stockage privé RH : hr-files/<agent_id>/...
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('hr-files', 'hr-files', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do update set public = false;
create or replace function private.can_read_agent_files(p_agent uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_perm('rh.read') or exists (select 1 from public.agents a where a.id = p_agent and private.is_my_agent(a.discord_id))
$$;
create policy hr_files_read on storage.objects for select to authenticated
  using (bucket_id = 'hr-files' and private.can_read_agent_files(private.safe_uuid((storage.foldername(name))[1])));

-- -----------------------------------------------------------------------------
-- RLS : RH, ou l'agent pour ses propres contrats (hors brouillons).
-- -----------------------------------------------------------------------------
alter table public.contract_template_versions enable row level security;
alter table public.contracts enable row level security;
alter table public.contract_versions enable row level security;
alter table public.contract_signatures enable row level security;
revoke all on public.contract_template_versions, public.contracts, public.contract_versions, public.contract_signatures from anon, authenticated;
grant select on public.contract_template_versions, public.contracts, public.contract_versions, public.contract_signatures to authenticated;

create policy templates_read on public.contract_template_versions for select to authenticated
  using (private.has_any_perm(array['rh.read', 'rh.contracts']));
create policy contracts_rh on public.contracts for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign']));
create policy contracts_self on public.contracts for select to authenticated using (status <> 'brouillon' and private.is_contract_agent(id));
create policy cversions_rh on public.contract_versions for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign']));
create policy cversions_self on public.contract_versions for select to authenticated using (sent_at is not null and private.is_contract_agent(contract_id));
create policy csign_rh on public.contract_signatures for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign']));
create policy csign_self on public.contract_signatures for select to authenticated using (private.is_contract_agent(contract_id));

grant execute on function public.contract_create(uuid, jsonb, text, uuid, boolean), public.contract_update_draft(uuid, jsonb),
  public.contract_send(uuid), public.contract_revise(uuid, jsonb, text), public.contract_sign(uuid, uuid, text),
  public.contract_countersign(uuid, uuid, text, text), public.contract_cancel(uuid, text),
  public.contract_template_publish(jsonb, jsonb, text) to authenticated;

alter publication supabase_realtime add table public.contracts;
