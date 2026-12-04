-- =============================================================================
-- 0064 — Gestion de crise ORSEC / NOVI.
--
-- * Fiche de préparation permanente de chaque service (représentant et
--   suppléant, consignes permanentes, moyens humains et matériels,
--   observations), tenue par les responsables du service.
-- * Dispositifs (ORSEC ou NOVI) préparés, activés, clôturés et réactivés par
--   la Préfecture (crise.manage) ; consultation par crise.read.
-- * Services engagés : consignes particulières, missions, accusé de réception,
--   déclaration de mobilisation, comptes rendus, demandes à la Préfecture.
-- * Centre de communication (annonces, messages, demandes et réponses),
--   documents avec visibilité par service, journal non modifiable.
-- Les services non engagés n'ont aucun accès. Les niveaux de mobilisation sont
-- des états internes au site, pas une classification réglementaire.
-- =============================================================================

insert into public.permissions(code, category, label, description, sensitive) values
  ('crise.read', 'Gestion de crise', 'Consulter les dispositifs ORSEC / NOVI',
   'Tableau de bord, fiches de préparation des services, comptes rendus, communications et archives', false),
  ('crise.manage', 'Gestion de crise', 'Diriger les dispositifs ORSEC / NOVI',
   'Créer, activer, clôturer et réactiver un dispositif ; services, consignes, missions, annonces, documents et réponses aux services', true)
on conflict (code) do nothing;
insert into public.user_permissions(user_id, permission_code)
select distinct user_id, c from public.user_permissions, unnest(array['crise.read', 'crise.manage']) c where permission_code = 'admin.permissions'
on conflict do nothing;

insert into storage.buckets(id, name, public, file_size_limit) values ('crise', 'crise', false, 15728640)
on conflict (id) do update set public = false;

-- -----------------------------------------------------------------------------
-- Tables
-- -----------------------------------------------------------------------------
create table public.crise_fiches (
  account_id uuid primary key references public.budget_accounts(id),
  rep_grade text, rep_last_name text, rep_first_name text, rep_phone text, rep_function text, rep_service text,
  rep_email text, rep_discord text check (rep_discord is null or rep_discord ~ '^[0-9]{5,25}$'), rep_notes text,
  sup_grade text, sup_last_name text, sup_first_name text, sup_phone text, sup_function text,
  sup_discord text check (sup_discord is null or sup_discord ~ '^[0-9]{5,25}$'),
  consignes text,
  staff_total int check (staff_total is null or staff_total between 0 and 100000),
  staff_lead int check (staff_lead is null or staff_lead between 0 and 100000),
  skills text, availability text,
  materiel jsonb not null default '[]'::jsonb check (jsonb_typeof(materiel) = 'array'),
  observations text,
  updated_at timestamptz not null default now(),
  updated_by_name text
);

create table public.crise_dispositifs (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique check (length(trim(ref)) between 2 and 40),
  name text not null check (length(trim(name)) between 3 and 120),
  type text not null check (type in ('ORSEC', 'NOVI')),
  status text not null default 'preparation' check (status in ('preparation', 'actif', 'cloture')),
  level text not null default 'veille' check (level in ('veille', 'pre_alerte', 'activation', 'renforcee', 'levee')),
  authority text, reason text, situation text, zone text, observations text, consignes text,
  planned_at timestamptz,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  created_by_name text,
  updated_at timestamptz not null default now(),
  closed_at timestamptz, close_reason text, close_authority text, close_observations text, closed_by_name text,
  bilan text
);

create table public.crise_services (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  account_id uuid not null references public.budget_accounts(id),
  account_name text not null,
  instructions text,
  added_at timestamptz not null default now(), added_by_name text,
  removed_at timestamptz, removed_by_name text,
  ack_at timestamptz, ack_by_name text,
  mob_status text not null default 'non_declare' check (mob_status in ('non_declare', 'en_cours', 'mobilise', 'partiel', 'indisponible')),
  staff_theoretical int check (staff_theoretical is null or staff_theoretical between 0 and 100000),
  staff_mobilized int check (staff_mobilized is null or staff_mobilized between 0 and 100000),
  vehicles int check (vehicles is null or vehicles between 0 and 100000),
  means_available text, means_unavailable text, delay text, difficulties text, mob_notes text,
  declared_at timestamptz, declared_by_name text,
  fiche_snapshot jsonb
);
create unique index crise_services_active on public.crise_services(dispositif_id, account_id) where removed_at is null;
create index crise_services_account on public.crise_services(account_id);

create table public.crise_missions (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  account_id uuid not null references public.budget_accounts(id),
  title text not null check (length(trim(title)) between 3 and 160),
  description text, objective text, instructions text, responsible text, info text,
  due_at timestamptz,
  status text not null default 'non_prise' check (status in ('non_prise', 'prise', 'en_cours', 'terminee', 'bloquee', 'intervention')),
  status_note text, status_at timestamptz, status_by_name text,
  created_at timestamptz not null default now(), created_by_name text,
  updated_at timestamptz not null default now(),
  removed_at timestamptz, removed_by_name text
);
create index crise_missions_dispositif on public.crise_missions(dispositif_id, account_id);

create table public.crise_rapports (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  account_id uuid not null references public.budget_accounts(id),
  account_name text not null,
  author_id uuid references public.profiles(id),
  author_name text not null,
  author_function text not null,
  subject text not null check (length(trim(subject)) between 3 and 160),
  description text not null check (length(trim(description)) between 1 and 6000),
  difficulties text, needs text,
  situation text not null check (situation in ('maitrisee', 'evolution', 'degradee', 'critique')),
  created_at timestamptz not null default now()
);
create index crise_rapports_dispositif on public.crise_rapports(dispositif_id, account_id, created_at desc);

create table public.crise_messages (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  kind text not null check (kind in ('annonce', 'message', 'demande', 'reponse')),
  account_id uuid references public.budget_accounts(id),
  parent_id uuid references public.crise_messages(id),
  category text check (category is null or category in ('moyens', 'operationnelle', 'renfort', 'clarification', 'coordination', 'autre')),
  subject text check (subject is null or length(subject) <= 160),
  body text not null check (length(trim(body)) between 1 and 6000),
  important boolean not null default false,
  status text check (status is null or status in ('attente', 'repondue', 'close')),
  from_prefecture boolean not null,
  author_id uuid references public.profiles(id),
  author_name text not null,
  author_service text not null,
  created_at timestamptz not null default now(),
  check ((kind = 'annonce') = (account_id is null)),
  check ((kind = 'reponse') = (parent_id is not null))
);
create index crise_messages_dispositif on public.crise_messages(dispositif_id, created_at);

create table public.crise_documents (
  id uuid primary key default gen_random_uuid(),
  dispositif_id uuid not null references public.crise_dispositifs(id),
  mission_id uuid references public.crise_missions(id),
  name text not null check (length(trim(name)) between 1 and 160),
  category text not null default 'autre' check (category in ('arrete', 'note', 'instruction', 'carte', 'administratif', 'consignes', 'annexe', 'autre')),
  path text not null unique,
  size bigint, mime text,
  accounts uuid[],
  created_at timestamptz not null default now(), created_by_name text,
  removed_at timestamptz, removed_by_name text
);

create table public.crise_journal (
  id bigint generated always as identity primary key,
  dispositif_id uuid references public.crise_dispositifs(id),
  account_id uuid references public.budget_accounts(id),
  action text not null,
  label text not null,
  details jsonb,
  actor_id uuid,
  actor_name text,
  created_at timestamptz not null default now()
);
create index crise_journal_dispositif on public.crise_journal(dispositif_id, created_at desc);

create or replace function private.crise_journal_immutable() returns trigger language plpgsql as $$
begin
  raise exception 'Le journal de crise ne peut être ni modifié ni supprimé' using errcode = '42501';
end $$;
create trigger crise_journal_no_update before update or delete on public.crise_journal for each row execute function private.crise_journal_immutable();
create trigger crise_rapports_no_delete before delete on public.crise_rapports for each row execute function private.forbid_delete();
create trigger crise_messages_no_delete before delete on public.crise_messages for each row execute function private.forbid_delete();
create trigger crise_dispositifs_no_delete before delete on public.crise_dispositifs for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Droits
-- -----------------------------------------------------------------------------
create or replace function private.crise_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['crise.read', 'crise.manage'])
$$;
create or replace function private.crise_manager() returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_perm('crise.manage')
$$;
-- Responsable du service, ou représentant / suppléant désigné (s'il a accès au service).
create or replace function private.crise_actor(p_account uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_budget_member(p_account, 'responsable')
    or (private.is_budget_member(p_account) and exists (
      select 1 from public.crise_fiches f join public.profiles p on p.id = auth.uid()
      where f.account_id = p_account and p.discord_id is not null and p.discord_id in (f.rep_discord, f.sup_discord)))
$$;
-- Le service est engagé dans un dispositif publié (actif ou clôturé) et l'utilisateur en est membre.
create or replace function private.crise_service_reader(p_dispositif uuid, p_account uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.is_budget_member(p_account) and exists (
    select 1 from public.crise_services s join public.crise_dispositifs d on d.id = s.dispositif_id
    where s.dispositif_id = p_dispositif and s.account_id = p_account and s.removed_at is null and d.status <> 'preparation')
$$;
create or replace function private.can_read_crise(p_dispositif uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.crise_staff() or exists (
    select 1 from public.crise_services s join public.crise_dispositifs d on d.id = s.dispositif_id
    where s.dispositif_id = p_dispositif and s.removed_at is null and d.status <> 'preparation' and private.is_budget_member(s.account_id))
$$;
create or replace function private.can_read_crise_doc(p_doc public.crise_documents) returns boolean language sql stable security definer set search_path = '' as $$
  select private.crise_staff() or (p_doc.removed_at is null and exists (
    select 1 from public.crise_services s join public.crise_dispositifs d on d.id = s.dispositif_id
    where s.dispositif_id = p_doc.dispositif_id and s.removed_at is null and d.status <> 'preparation'
      and (p_doc.accounts is null or s.account_id = any(p_doc.accounts)) and private.is_budget_member(s.account_id)))
$$;
create or replace function private.can_read_crise_file(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.crise_documents d where d.path = p_name and private.can_read_crise_doc(d))
$$;

-- Dispositif modifiable (pas clôturé), verrouillé pour l'opération.
create or replace function private.crise_lock(p_dispositif uuid, p_open_only boolean default true) returns public.crise_dispositifs
language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs;
begin
  select * into d from public.crise_dispositifs where id = p_dispositif for update;
  if d.id is null then raise exception 'Dispositif introuvable' using errcode = 'P0002'; end if;
  if p_open_only and d.status = 'cloture' then raise exception 'Dispositif clôturé : réactivez-le pour le modifier' using errcode = '55000'; end if;
  return d;
end $$;

-- Texte facultatif nettoyé, longueur bornée.
create or replace function private.crise_txt(p jsonb, p_key text, p_max int default 6000, p_required_label text default null) returns text
language plpgsql immutable as $$
declare v text := nullif(trim(coalesce(p ->> p_key, '')), '');
begin
  if v is null and p_required_label is not null then raise exception '% obligatoire', p_required_label using errcode = '22023'; end if;
  if length(v) > p_max then raise exception 'Texte trop long (% caractères au plus)', p_max using errcode = '22023'; end if;
  return v;
end $$;
create or replace function private.crise_int(p jsonb, p_key text) returns int language plpgsql immutable as $$
declare v text := nullif(trim(coalesce(p ->> p_key, '')), '');
begin
  if v is null then return null; end if;
  if v !~ '^[0-9]{1,6}$' then raise exception 'Nombre entier positif attendu' using errcode = '22023'; end if;
  return v::int;
end $$;

create or replace function private.crise_log(p_dispositif uuid, p_account uuid, p_action text, p_label text, p_details jsonb default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.crise_journal(dispositif_id, account_id, action, label, details, actor_id, actor_name)
  values (p_dispositif, p_account, p_action, p_label, p_details, auth.uid(), coalesce(private.actor_name(), 'Système'));
end $$;

-- Notifications internes aux membres d'un service.
create or replace function private.crise_notify_service(p_account uuid, p_title text, p_link text, p_dedupe text, p_priority text default 'high')
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  for v in select distinct p.id from public.budget_account_members m join public.profiles p on p.discord_id = m.discord_id
           where m.account_id = p_account and m.revoked_at is null and p.status in ('pending', 'approved') loop
    perform private.notify(v, 'crise', p_title, null, p_link, p_priority, 'crise_dispositifs', null, p_dedupe || '-' || v);
  end loop;
end $$;

create or replace function private.crise_label(p_type text, p_name text) returns text language sql immutable as $$
  select p_type || ' « ' || p_name || ' »'
$$;

-- -----------------------------------------------------------------------------
-- Fiche de préparation
-- -----------------------------------------------------------------------------
create or replace function private.crise_fiche_json(p_account uuid) returns jsonb language sql stable security definer set search_path = '' as $$
  select to_jsonb(f) - 'account_id' from public.crise_fiches f where f.account_id = p_account
$$;

create or replace function public.crise_fiche_save(p_account uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  a public.budget_accounts; old public.crise_fiches; v_mat jsonb := '[]'::jsonb; it jsonb; v_q text; v_sup boolean; v_rep_changed boolean; s record;
begin
  select * into a from public.budget_accounts where id = p_account;
  if a.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  if not (private.crise_manager() or private.is_budget_member(p_account, 'responsable')) then
    raise exception 'Seuls les responsables du service peuvent modifier la fiche' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p -> 'materiel', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p -> 'materiel', '[]'::jsonb)) > 100 then
    raise exception 'Liste de matériels invalide' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p -> 'materiel', '[]'::jsonb)) loop
    if coalesce(it ->> 'categorie', '') not in ('vehicule', 'equipement', 'specialise', 'communication', 'autre') then
      raise exception 'Catégorie de matériel inconnue' using errcode = '22023';
    end if;
    v_q := coalesce(it ->> 'quantite', '0');
    if v_q !~ '^[0-9]{1,6}$' then raise exception 'Quantité invalide' using errcode = '22023'; end if;
    v_mat := v_mat || jsonb_build_array(jsonb_build_object('categorie', it ->> 'categorie',
      'designation', private.crise_txt(it, 'designation', 120, 'Désignation du matériel'), 'quantite', v_q::int));
  end loop;
  v_sup := coalesce(private.crise_txt(p, 'sup_last_name', 80), private.crise_txt(p, 'sup_first_name', 80), private.crise_txt(p, 'sup_phone', 40),
    private.crise_txt(p, 'sup_grade', 80), private.crise_txt(p, 'sup_function', 120)) is not null;
  if coalesce(p ->> 'rep_email', '') <> '' and p ->> 'rep_email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse électronique invalide' using errcode = '22023';
  end if;
  if coalesce(p ->> 'rep_discord', '') <> '' and p ->> 'rep_discord' !~ '^[0-9]{5,25}$' or coalesce(p ->> 'sup_discord', '') <> '' and p ->> 'sup_discord' !~ '^[0-9]{5,25}$' then
    raise exception 'Identifiant Discord numérique attendu' using errcode = '22023';
  end if;
  select * into old from public.crise_fiches where account_id = p_account for update;
  insert into public.crise_fiches as f(account_id, rep_grade, rep_last_name, rep_first_name, rep_phone, rep_function, rep_service, rep_email, rep_discord, rep_notes,
    sup_grade, sup_last_name, sup_first_name, sup_phone, sup_function, sup_discord, consignes, staff_total, staff_lead, skills, availability, materiel, observations,
    updated_at, updated_by_name)
  values (p_account,
    private.crise_txt(p, 'rep_grade', 80, 'Grade du représentant'), private.crise_txt(p, 'rep_last_name', 80, 'Nom du représentant'),
    private.crise_txt(p, 'rep_first_name', 80, 'Prénom du représentant'), private.crise_txt(p, 'rep_phone', 40, 'Téléphone du représentant'),
    private.crise_txt(p, 'rep_function', 120, 'Fonction du représentant'), private.crise_txt(p, 'rep_service', 120, 'Service d''appartenance du représentant'),
    private.crise_txt(p, 'rep_email', 160), private.crise_txt(p, 'rep_discord', 25), private.crise_txt(p, 'rep_notes', 2000),
    case when v_sup then private.crise_txt(p, 'sup_grade', 80, 'Grade du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_last_name', 80, 'Nom du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_first_name', 80, 'Prénom du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_phone', 40, 'Téléphone du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_function', 120, 'Fonction du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_discord', 25) end,
    private.crise_txt(p, 'consignes', 8000), private.crise_int(p, 'staff_total'), private.crise_int(p, 'staff_lead'),
    private.crise_txt(p, 'skills', 3000), private.crise_txt(p, 'availability', 2000), v_mat, private.crise_txt(p, 'observations', 6000),
    now(), private.actor_name())
  on conflict (account_id) do update set rep_grade = excluded.rep_grade, rep_last_name = excluded.rep_last_name, rep_first_name = excluded.rep_first_name,
    rep_phone = excluded.rep_phone, rep_function = excluded.rep_function, rep_service = excluded.rep_service, rep_email = excluded.rep_email,
    rep_discord = excluded.rep_discord, rep_notes = excluded.rep_notes, sup_grade = excluded.sup_grade, sup_last_name = excluded.sup_last_name,
    sup_first_name = excluded.sup_first_name, sup_phone = excluded.sup_phone, sup_function = excluded.sup_function, sup_discord = excluded.sup_discord,
    consignes = excluded.consignes, staff_total = excluded.staff_total, staff_lead = excluded.staff_lead, skills = excluded.skills,
    availability = excluded.availability, materiel = excluded.materiel, observations = excluded.observations,
    updated_at = now(), updated_by_name = excluded.updated_by_name;

  v_rep_changed := old.account_id is null
    or (old.rep_grade, old.rep_last_name, old.rep_first_name, old.rep_phone, old.sup_last_name, old.sup_first_name, old.sup_phone)
       is distinct from (private.crise_txt(p, 'rep_grade', 80), private.crise_txt(p, 'rep_last_name', 80), private.crise_txt(p, 'rep_first_name', 80),
         private.crise_txt(p, 'rep_phone', 40), case when v_sup then private.crise_txt(p, 'sup_last_name', 80) end,
         case when v_sup then private.crise_txt(p, 'sup_first_name', 80) end, case when v_sup then private.crise_txt(p, 'sup_phone', 40) end);
  perform private.crise_log(null, p_account, case when old.account_id is null then 'fiche_creation' else 'fiche_modification' end,
    'Fiche de préparation de ' || a.name || case when old.account_id is null then ' créée' else ' mise à jour' end,
    jsonb_build_object('avant', case when old.account_id is not null then to_jsonb(old) - 'account_id' end, 'apres', private.crise_fiche_json(p_account)));
  if v_rep_changed and old.account_id is not null then
    for s in select cs.dispositif_id from public.crise_services cs join public.crise_dispositifs d on d.id = cs.dispositif_id
             where cs.account_id = p_account and cs.removed_at is null and d.status <> 'cloture' loop
      perform private.crise_log(s.dispositif_id, p_account, 'representant', 'Changement de représentant : ' || a.name,
        jsonb_build_object('representant', concat_ws(' ', private.crise_txt(p, 'rep_grade', 80), private.crise_txt(p, 'rep_first_name', 80), upper(private.crise_txt(p, 'rep_last_name', 80))),
          'telephone', private.crise_txt(p, 'rep_phone', 40)));
    end loop;
  end if;
end $$;

-- Toutes les fiches (Préfecture) : services actifs, fiche éventuelle.
create or replace function public.crise_fiches_overview()
returns table (account_id uuid, name text, kind text, fiche jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.crise_staff() then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return query select a.id, a.name, a.kind, private.crise_fiche_json(a.id) from public.budget_accounts a where a.active order by a.sort_order, a.name;
end $$;

-- Fiche d'un service (membres du service, ou Préfecture).
create or replace function public.crise_fiche(p_account uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.budget_accounts;
begin
  if not (private.crise_staff() or private.is_budget_member(p_account)) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into a from public.budget_accounts where id = p_account;
  if a.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  return jsonb_build_object('account_id', a.id, 'name', a.name, 'kind', a.kind, 'fiche', private.crise_fiche_json(a.id),
    'canEdit', private.crise_manager() or private.is_budget_member(p_account, 'responsable'),
    'members', coalesce((select jsonb_agg(jsonb_build_object('discord_id', m.discord_id, 'name', m.name, 'role', m.role) order by m.name)
      from public.budget_account_members m where m.account_id = p_account and m.revoked_at is null), '[]'::jsonb));
end $$;

-- -----------------------------------------------------------------------------
-- Dispositifs
-- -----------------------------------------------------------------------------
create or replace function public.crise_dispositif_save(p_id uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; v_id uuid; v_type text := upper(coalesce(p ->> 'type', '')); v_level text := coalesce(nullif(p ->> 'level', ''), 'veille');
  v_ref text := upper(private.crise_txt(p, 'ref', 40)); v_planned timestamptz; s record; v_new public.crise_dispositifs;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  if v_type not in ('ORSEC', 'NOVI') then raise exception 'Type de dispositif : ORSEC ou NOVI' using errcode = '22023'; end if;
  if v_level not in ('veille', 'pre_alerte', 'activation', 'renforcee', 'levee') then raise exception 'Niveau de mobilisation inconnu' using errcode = '22023'; end if;
  if v_ref is not null and v_ref !~ '^[A-Z0-9][A-Z0-9 /_.-]{1,39}$' then raise exception 'Référence : lettres, chiffres, tirets' using errcode = '22023'; end if;
  begin v_planned := nullif(p ->> 'planned_at', '')::timestamptz; exception when others then raise exception 'Date d''activation prévue invalide' using errcode = '22023'; end;
  if p_id is null then
    insert into public.crise_dispositifs(ref, name, type, level, authority, reason, situation, zone, observations, consignes, planned_at, created_by_name)
    values (coalesce(v_ref, private.new_ref(v_type)), private.crise_txt(p, 'name', 120, 'Nom du dispositif'), v_type, v_level,
      private.crise_txt(p, 'authority', 160), private.crise_txt(p, 'reason', 2000), private.crise_txt(p, 'situation', 8000), private.crise_txt(p, 'zone', 500),
      private.crise_txt(p, 'observations', 4000), private.crise_txt(p, 'consignes', 20000), v_planned, private.actor_name())
    returning * into v_new;
    perform private.crise_log(v_new.id, null, 'creation', 'Dispositif ' || private.crise_label(v_type, v_new.name) || ' créé (' || v_new.ref || ')', to_jsonb(v_new));
    perform private.audit('crise_creation', 'crise_dispositifs', v_new.id::text, null, to_jsonb(v_new), 'crise');
    return v_new.id;
  end if;
  d := private.crise_lock(p_id);
  update public.crise_dispositifs set ref = coalesce(v_ref, ref), name = private.crise_txt(p, 'name', 120, 'Nom du dispositif'), type = v_type, level = v_level,
    authority = private.crise_txt(p, 'authority', 160), reason = private.crise_txt(p, 'reason', 2000), situation = private.crise_txt(p, 'situation', 8000),
    zone = private.crise_txt(p, 'zone', 500), observations = private.crise_txt(p, 'observations', 4000), consignes = private.crise_txt(p, 'consignes', 20000),
    planned_at = v_planned, updated_at = now()
  where id = p_id returning * into v_new;
  if v_new.consignes is distinct from d.consignes then
    perform private.crise_log(p_id, null, 'consignes', 'Consignes générales modifiées', jsonb_build_object('avant', d.consignes, 'apres', v_new.consignes));
  end if;
  if v_new.level is distinct from d.level then
    perform private.crise_log(p_id, null, 'niveau', 'Niveau de mobilisation : ' || d.level || ' → ' || v_new.level, jsonb_build_object('avant', d.level, 'apres', v_new.level));
  end if;
  if (to_jsonb(v_new) - 'consignes' - 'level' - 'updated_at') is distinct from (to_jsonb(d) - 'consignes' - 'level' - 'updated_at') then
    perform private.crise_log(p_id, null, 'modification', 'Informations générales du dispositif modifiées',
      jsonb_build_object('avant', to_jsonb(d) - 'consignes', 'apres', to_jsonb(v_new) - 'consignes'));
  end if;
  if d.status = 'actif' and (v_new.consignes is distinct from d.consignes or v_new.level is distinct from d.level) then
    for s in select account_id from public.crise_services where dispositif_id = p_id and removed_at is null loop
      perform private.crise_notify_service(s.account_id, private.crise_label(v_new.type, v_new.name) || ' : '
        || case when v_new.level is distinct from d.level then 'niveau de mobilisation modifié' else 'consignes générales mises à jour' end,
        '/crise/' || p_id || '/service/' || s.account_id, 'crise-maj-' || p_id || '-' || extract(epoch from clock_timestamp())::bigint);
    end loop;
  end if;
  return p_id;
end $$;

-- Sélection des services (ajout / retrait).
create or replace function public.crise_services_set(p_dispositif uuid, p_accounts uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; a record; s record;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_dispositif);
  p_accounts := coalesce(p_accounts, '{}');
  for s in select * from public.crise_services where dispositif_id = p_dispositif and removed_at is null and not (account_id = any(p_accounts)) loop
    update public.crise_services set removed_at = now(), removed_by_name = private.actor_name() where id = s.id;
    perform private.crise_log(p_dispositif, s.account_id, 'service_retrait', 'Service retiré : ' || s.account_name);
    if d.status = 'actif' then
      perform private.crise_notify_service(s.account_id, 'Votre service n''est plus engagé dans ' || private.crise_label(d.type, d.name), '/crise/service/' || s.account_id,
        'crise-retrait-' || s.id, 'normal');
    end if;
  end loop;
  for a in select b.id, b.name from public.budget_accounts b where b.id = any(p_accounts) and b.active
           and not exists (select 1 from public.crise_services x where x.dispositif_id = p_dispositif and x.account_id = b.id and x.removed_at is null) loop
    insert into public.crise_services(dispositif_id, account_id, account_name, added_by_name, fiche_snapshot)
    values (p_dispositif, a.id, a.name, private.actor_name(), case when d.status = 'actif' then private.crise_fiche_json(a.id) end);
    perform private.crise_log(p_dispositif, a.id, 'service_ajout', 'Service ajouté : ' || a.name);
    if d.status = 'actif' then perform private.crise_announce_service(d, a.id, a.name); end if;
  end loop;
  if exists (select 1 from unnest(p_accounts) x where not exists (select 1 from public.budget_accounts b where b.id = x and b.active)) then
    raise exception 'Service inconnu ou désactivé' using errcode = '22023';
  end if;
end $$;

-- Prévenir un service engagé dans un dispositif actif (site + Discord).
create or replace function private.crise_announce_service(d public.crise_dispositifs, p_account uuid, p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.crise_notify_service(p_account, 'Activation ' || private.crise_label(d.type, d.name) || ' : votre service est engagé',
    '/crise/' || d.id || '/service/' || p_account, 'crise-activation-' || d.id || '-' || coalesce(extract(epoch from d.activated_at)::bigint, 0), 'urgent');
  perform private.budget_event('crise_activation', 'crise-act-' || d.id || '-' || p_account || '-' || coalesce(extract(epoch from d.activated_at)::bigint, 0), p_account,
    '/crise/' || d.id || '/service/' || p_account,
    jsonb_build_object('type', d.type, 'dispositif', d.name, 'ref', d.ref, 'niveau', private.crise_level_label(d.level), 'zone', coalesce(d.zone, '—')), null);
end $$;

create or replace function private.crise_level_label(p text) returns text language sql immutable as $$
  select case p when 'veille' then 'Veille' when 'pre_alerte' then 'Pré-alerte' when 'activation' then 'Activation'
    when 'renforcee' then 'Mobilisation renforcée' when 'levee' then 'Levée du dispositif' else p end
$$;

-- Consignes particulières d'un service.
create or replace function public.crise_service_instructions(p_dispositif uuid, p_account uuid, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; s public.crise_services; v text := nullif(trim(coalesce(p_text, '')), '');
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_dispositif);
  if length(v) > 8000 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  select * into s from public.crise_services where dispositif_id = p_dispositif and account_id = p_account and removed_at is null for update;
  if s.id is null then raise exception 'Service non engagé dans ce dispositif' using errcode = 'P0002'; end if;
  if v is not distinct from s.instructions then return; end if;
  update public.crise_services set instructions = v where id = s.id;
  perform private.crise_log(p_dispositif, p_account, 'consignes_service', 'Consignes particulières modifiées : ' || s.account_name,
    jsonb_build_object('avant', s.instructions, 'apres', v));
  if d.status = 'actif' then
    perform private.crise_notify_service(p_account, private.crise_label(d.type, d.name) || ' : consignes particulières mises à jour',
      '/crise/' || d.id || '/service/' || p_account, 'crise-csv-' || s.id || '-' || extract(epoch from clock_timestamp())::bigint);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Missions
-- -----------------------------------------------------------------------------
create or replace function public.crise_mission_save(p_id uuid, p_dispositif uuid, p_account uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; m public.crise_missions; v_new public.crise_missions; v_due timestamptz;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  if p_id is not null then
    select * into m from public.crise_missions where id = p_id and removed_at is null;
    if m.id is null then raise exception 'Mission introuvable' using errcode = 'P0002'; end if;
    p_dispositif := m.dispositif_id; p_account := m.account_id;
  end if;
  d := private.crise_lock(p_dispositif);
  if not exists (select 1 from public.crise_services where dispositif_id = p_dispositif and account_id = p_account and removed_at is null) then
    raise exception 'Service non engagé dans ce dispositif' using errcode = '22023';
  end if;
  begin v_due := nullif(p ->> 'due_at', '')::timestamptz; exception when others then raise exception 'Échéance invalide' using errcode = '22023'; end;
  if p_id is null then
    insert into public.crise_missions(dispositif_id, account_id, title, description, objective, instructions, responsible, info, due_at, created_by_name)
    values (p_dispositif, p_account, private.crise_txt(p, 'title', 160, 'Intitulé de la mission'), private.crise_txt(p, 'description', 6000),
      private.crise_txt(p, 'objective', 3000), private.crise_txt(p, 'instructions', 6000), private.crise_txt(p, 'responsible', 160),
      private.crise_txt(p, 'info', 4000), v_due, private.actor_name())
    returning * into v_new;
    perform private.crise_log(p_dispositif, p_account, 'mission_ajout', 'Mission attribuée : ' || v_new.title, to_jsonb(v_new));
  else
    update public.crise_missions set title = private.crise_txt(p, 'title', 160, 'Intitulé de la mission'), description = private.crise_txt(p, 'description', 6000),
      objective = private.crise_txt(p, 'objective', 3000), instructions = private.crise_txt(p, 'instructions', 6000),
      responsible = private.crise_txt(p, 'responsible', 160), info = private.crise_txt(p, 'info', 4000), due_at = v_due, updated_at = now()
    where id = p_id returning * into v_new;
    perform private.crise_log(p_dispositif, p_account, 'mission_modification', 'Mission modifiée : ' || v_new.title,
      jsonb_build_object('avant', to_jsonb(m), 'apres', to_jsonb(v_new)));
  end if;
  if d.status = 'actif' then
    perform private.crise_notify_service(p_account, private.crise_label(d.type, d.name) || ' : mission ' || case when p_id is null then 'attribuée' else 'modifiée' end || ' — ' || v_new.title,
      '/crise/' || d.id || '/service/' || p_account, 'crise-mis-' || v_new.id || '-' || extract(epoch from clock_timestamp())::bigint);
  end if;
  return v_new.id;
end $$;

create or replace function public.crise_mission_remove(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.crise_missions;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  select * into m from public.crise_missions where id = p_id and removed_at is null;
  if m.id is null then raise exception 'Mission introuvable' using errcode = 'P0002'; end if;
  perform private.crise_lock(m.dispositif_id);
  update public.crise_missions set removed_at = now(), removed_by_name = private.actor_name() where id = p_id;
  perform private.crise_log(m.dispositif_id, m.account_id, 'mission_retrait', 'Mission retirée : ' || m.title, jsonb_build_object('motif', nullif(trim(coalesce(p_reason, '')), '')));
end $$;

create or replace function public.crise_mission_status(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.crise_missions; d public.crise_dispositifs; v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  select * into m from public.crise_missions where id = p_id and removed_at is null for update;
  if m.id is null then raise exception 'Mission introuvable' using errcode = 'P0002'; end if;
  if not (private.crise_manager() or private.crise_actor(m.account_id)) then
    raise exception 'Seuls le représentant ou un responsable du service peuvent actualiser la mission' using errcode = '42501';
  end if;
  select * into d from public.crise_dispositifs where id = m.dispositif_id;
  if d.status <> 'actif' then raise exception 'Le dispositif n''est pas actif' using errcode = '55000'; end if;
  if p_status not in ('non_prise', 'prise', 'en_cours', 'terminee', 'bloquee', 'intervention') then raise exception 'État inconnu' using errcode = '22023'; end if;
  if length(v_note) > 2000 then raise exception 'Commentaire trop long' using errcode = '22023'; end if;
  if p_status in ('bloquee', 'intervention') and v_note is null then raise exception 'Précisez la difficulté' using errcode = '22023'; end if;
  update public.crise_missions set status = p_status, status_note = v_note, status_at = now(), status_by_name = private.actor_name(), updated_at = now() where id = p_id;
  perform private.crise_log(m.dispositif_id, m.account_id, 'mission_etat', 'Mission « ' || m.title || ' » : ' || m.status || ' → ' || p_status,
    jsonb_build_object('avant', m.status, 'apres', p_status, 'commentaire', v_note));
  if p_status in ('bloquee', 'intervention') then
    perform private.notify_perm('crise.manage', 'crise', private.crise_label(d.type, d.name) || ' : mission ' || case p_status when 'bloquee' then 'bloquée' else 'nécessitant une intervention' end
      || ' (' || (select name from public.budget_accounts where id = m.account_id) || ')', v_note, '/crise/' || d.id, 'urgent', 'crise_missions', p_id::text,
      'crise-mst-' || p_id || '-' || extract(epoch from clock_timestamp())::bigint);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Activation, clôture, réactivation
-- -----------------------------------------------------------------------------
create or replace function public.crise_activate(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; s record; n int;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_id);
  if d.status = 'actif' then raise exception 'Ce dispositif est déjà actif' using errcode = '55000'; end if;
  select count(*) into n from public.crise_services where dispositif_id = p_id and removed_at is null;
  if n = 0 then raise exception 'Sélectionnez au moins un service avant l''activation' using errcode = '22023'; end if;
  update public.crise_dispositifs set status = 'actif', activated_at = now(), level = case when level in ('veille', 'pre_alerte', 'levee') then 'activation' else level end,
    updated_at = now() where id = p_id returning * into d;
  update public.crise_services set fiche_snapshot = private.crise_fiche_json(account_id) where dispositif_id = p_id and removed_at is null;
  perform private.crise_log(p_id, null, 'activation', 'Dispositif ' || private.crise_label(d.type, d.name) || ' activé',
    jsonb_build_object('services', (select jsonb_agg(account_name order by account_name) from public.crise_services where dispositif_id = p_id and removed_at is null)));
  perform private.audit('crise_activation', 'crise_dispositifs', p_id::text, null, to_jsonb(d), 'crise');
  for s in select account_id, account_name from public.crise_services where dispositif_id = p_id and removed_at is null loop
    perform private.crise_announce_service(d, s.account_id, s.account_name);
  end loop;
  perform private.notify_perm('crise.read', 'crise', 'Dispositif ' || private.crise_label(d.type, d.name) || ' activé', null, '/crise/' || p_id, 'high',
    'crise_dispositifs', p_id::text, 'crise-actp-' || p_id || '-' || extract(epoch from d.activated_at)::bigint);
end $$;

create or replace function public.crise_close(p_id uuid, p_reason text, p_closed_at timestamptz, p_authority text, p_observations text, p_bilan text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; s record; v_reason text := nullif(trim(coalesce(p_reason, '')), ''); v_auth text := nullif(trim(coalesce(p_authority, '')), '');
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_id);
  if v_reason is null then raise exception 'Motif de clôture obligatoire' using errcode = '22023'; end if;
  if v_auth is null then raise exception 'Autorité ayant décidé la clôture obligatoire' using errcode = '22023'; end if;
  if length(v_reason) > 2000 or length(v_auth) > 160 or length(p_observations) > 6000 or length(p_bilan) > 20000 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  update public.crise_dispositifs set status = 'cloture', closed_at = coalesce(p_closed_at, now()), close_reason = v_reason, close_authority = v_auth,
    close_observations = nullif(trim(coalesce(p_observations, '')), ''), bilan = coalesce(nullif(trim(coalesce(p_bilan, '')), ''), bilan),
    closed_by_name = private.actor_name(), level = 'levee', updated_at = now()
  where id = p_id returning * into d;
  update public.crise_messages set status = 'close' where dispositif_id = p_id and kind = 'demande' and status = 'attente';
  perform private.crise_log(p_id, null, 'cloture', 'Dispositif clôturé : ' || v_reason, jsonb_build_object('autorite', v_auth, 'date', d.closed_at, 'observations', d.close_observations));
  perform private.audit('crise_cloture', 'crise_dispositifs', p_id::text, null, to_jsonb(d), 'crise', v_reason);
  for s in select account_id from public.crise_services where dispositif_id = p_id and removed_at is null loop
    perform private.crise_notify_service(s.account_id, private.crise_label(d.type, d.name) || ' : dispositif clôturé', '/crise/' || p_id || '/service/' || s.account_id,
      'crise-clo-' || p_id || '-' || extract(epoch from clock_timestamp())::bigint, 'normal');
  end loop;
  perform private.budget_event('crise_cloture', 'crise-clo-' || p_id || '-' || extract(epoch from clock_timestamp())::bigint, null, '/crise/' || p_id,
    jsonb_build_object('type', d.type, 'dispositif', d.name, 'ref', d.ref, 'motif', v_reason), null);
end $$;

create or replace function public.crise_bilan_save(p_id uuid, p_bilan text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; v text := nullif(trim(coalesce(p_bilan, '')), '');
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_id, false);
  if d.status <> 'cloture' then raise exception 'Le bilan final se renseigne après la clôture' using errcode = '55000'; end if;
  if length(v) > 20000 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  update public.crise_dispositifs set bilan = v, updated_at = now() where id = p_id;
  perform private.crise_log(p_id, null, 'bilan', 'Bilan final ' || case when d.bilan is null then 'renseigné' else 'modifié' end, jsonb_build_object('avant', d.bilan, 'apres', v));
end $$;

create or replace function public.crise_reactivate(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; v_old public.crise_dispositifs; s record; v_reason text := nullif(trim(coalesce(p_reason, '')), '');
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_id, false); v_old := d;
  if d.status <> 'cloture' then raise exception 'Seul un dispositif clôturé peut être réactivé' using errcode = '55000'; end if;
  if v_reason is null then raise exception 'Motif de réactivation obligatoire' using errcode = '22023'; end if;
  update public.crise_dispositifs set status = 'actif', activated_at = now(), level = 'activation', closed_at = null, close_reason = null, close_authority = null,
    close_observations = null, closed_by_name = null, updated_at = now()
  where id = p_id returning * into d;
  perform private.crise_log(p_id, null, 'reactivation', 'Dispositif réactivé : ' || v_reason, jsonb_build_object('motif', v_reason, 'cloture_precedente', jsonb_build_object(
    'date', v_old.closed_at, 'motif', v_old.close_reason, 'autorite', v_old.close_authority, 'par', v_old.closed_by_name)));
  perform private.audit('crise_reactivation', 'crise_dispositifs', p_id::text, null, to_jsonb(d), 'crise', v_reason);
  for s in select account_id, account_name from public.crise_services where dispositif_id = p_id and removed_at is null loop
    perform private.crise_announce_service(d, s.account_id, s.account_name);
  end loop;
end $$;

-- -----------------------------------------------------------------------------
-- Côté service : accusé de réception, mobilisation, comptes rendus
-- -----------------------------------------------------------------------------
create or replace function private.crise_service_open(p_dispositif uuid, p_account uuid) returns public.crise_services
language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; s public.crise_services;
begin
  if not (private.crise_actor(p_account) or private.crise_manager()) then
    raise exception 'Seuls le représentant désigné ou un responsable du service peuvent effectuer cette action' using errcode = '42501';
  end if;
  select * into d from public.crise_dispositifs where id = p_dispositif;
  if d.id is null then raise exception 'Dispositif introuvable' using errcode = 'P0002'; end if;
  if d.status <> 'actif' then raise exception 'Le dispositif n''est pas actif' using errcode = '55000'; end if;
  select * into s from public.crise_services where dispositif_id = p_dispositif and account_id = p_account and removed_at is null for update;
  if s.id is null then raise exception 'Service non engagé dans ce dispositif' using errcode = '42501'; end if;
  return s;
end $$;

create or replace function public.crise_ack(p_dispositif uuid, p_account uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.crise_services;
begin
  s := private.crise_service_open(p_dispositif, p_account);
  if s.ack_at is not null then return; end if;
  update public.crise_services set ack_at = now(), ack_by_name = private.actor_name() where id = s.id;
  perform private.crise_log(p_dispositif, p_account, 'accuse_reception', 'Accusé de réception : ' || s.account_name);
end $$;

create or replace function public.crise_mobilisation_declare(p_dispositif uuid, p_account uuid, p jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.crise_services; v_status text := coalesce(nullif(p ->> 'mob_status', ''), 'en_cours'); v_new public.crise_services;
begin
  s := private.crise_service_open(p_dispositif, p_account);
  if v_status not in ('en_cours', 'mobilise', 'partiel', 'indisponible') then raise exception 'État de mobilisation inconnu' using errcode = '22023'; end if;
  update public.crise_services set mob_status = v_status, staff_theoretical = private.crise_int(p, 'staff_theoretical'),
    staff_mobilized = private.crise_int(p, 'staff_mobilized'), vehicles = private.crise_int(p, 'vehicles'),
    means_available = private.crise_txt(p, 'means_available', 3000), means_unavailable = private.crise_txt(p, 'means_unavailable', 3000),
    delay = private.crise_txt(p, 'delay', 200), difficulties = private.crise_txt(p, 'difficulties', 3000), mob_notes = private.crise_txt(p, 'mob_notes', 3000),
    declared_at = now(), declared_by_name = private.actor_name(), ack_at = coalesce(ack_at, now()), ack_by_name = coalesce(ack_by_name, private.actor_name())
  where id = s.id returning * into v_new;
  perform private.crise_log(p_dispositif, p_account, 'mobilisation', 'Déclaration de mobilisation : ' || s.account_name,
    jsonb_build_object('etat', v_status, 'effectif_theorique', v_new.staff_theoretical, 'effectif_mobilise', v_new.staff_mobilized, 'vehicules', v_new.vehicles,
      'moyens_disponibles', v_new.means_available, 'moyens_indisponibles', v_new.means_unavailable, 'delai', v_new.delay, 'difficultes', v_new.difficulties,
      'observations', v_new.mob_notes));
end $$;

create or replace function public.crise_rapport_add(p_dispositif uuid, p_account uuid, p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare s public.crise_services; v_id uuid; v_sit text := coalesce(p ->> 'situation', ''); d public.crise_dispositifs; v_subject text;
begin
  s := private.crise_service_open(p_dispositif, p_account);
  if v_sit not in ('maitrisee', 'evolution', 'degradee', 'critique') then raise exception 'État de la situation obligatoire' using errcode = '22023'; end if;
  v_subject := private.crise_txt(p, 'subject', 160, 'Objet du compte rendu');
  insert into public.crise_rapports(dispositif_id, account_id, account_name, author_id, author_name, author_function, subject, description, difficulties, needs, situation)
  values (p_dispositif, p_account, s.account_name, auth.uid(), coalesce(private.actor_name(), 'Inconnu'), private.crise_txt(p, 'author_function', 120, 'Fonction'),
    v_subject, private.crise_txt(p, 'description', 6000, 'Description'), private.crise_txt(p, 'difficulties', 3000), private.crise_txt(p, 'needs', 3000), v_sit)
  returning id into v_id;
  perform private.crise_log(p_dispositif, p_account, 'compte_rendu', 'Compte rendu de ' || s.account_name || ' : ' || v_subject, jsonb_build_object('situation', v_sit));
  select * into d from public.crise_dispositifs where id = p_dispositif;
  perform private.notify_perm('crise.read', 'crise', private.crise_label(d.type, d.name) || ' : compte rendu de ' || s.account_name, v_subject, '/crise/' || p_dispositif,
    case when v_sit in ('degradee', 'critique') then 'urgent' else 'normal' end, 'crise_rapports', v_id::text, 'crise-cr-' || v_id);
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Communication : annonces, messages, demandes, réponses
-- -----------------------------------------------------------------------------
create or replace function public.crise_message_send(p_dispositif uuid, p_kind text, p_account uuid, p_parent uuid, p_category text, p_subject text, p_body text,
  p_important boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; par public.crise_messages; v_id uuid; v_pref boolean; v_service text; v_subject text := nullif(trim(coalesce(p_subject, '')), '');
  s record; v_body text := nullif(trim(coalesce(p_body, '')), '');
begin
  select * into d from public.crise_dispositifs where id = p_dispositif;
  if d.id is null then raise exception 'Dispositif introuvable' using errcode = 'P0002'; end if;
  if d.status <> 'actif' then raise exception 'Le dispositif n''est pas actif' using errcode = '55000'; end if;
  if v_body is null then raise exception 'Message vide' using errcode = '22023'; end if;
  if length(v_body) > 6000 or length(v_subject) > 160 then raise exception 'Texte trop long' using errcode = '22023'; end if;
  if p_kind = 'reponse' then
    select * into par from public.crise_messages where id = p_parent and dispositif_id = p_dispositif;
    if par.id is null or par.kind not in ('message', 'demande') then raise exception 'Message d''origine introuvable' using errcode = 'P0002'; end if;
    p_account := par.account_id;
  end if;
  if p_kind in ('annonce', 'message') or (p_kind = 'reponse' and private.crise_manager() and not private.crise_actor(p_account)) then
    if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
    v_pref := true;
  elsif p_kind in ('demande', 'reponse') then
    if not private.crise_actor(p_account) then
      raise exception 'Seuls le représentant désigné ou un responsable du service peuvent écrire à la Préfecture' using errcode = '42501';
    end if;
    v_pref := false;
  else
    raise exception 'Type de message inconnu' using errcode = '22023';
  end if;
  if p_kind = 'annonce' then p_account := null;
  elsif not exists (select 1 from public.crise_services where dispositif_id = p_dispositif and account_id = p_account and removed_at is null) then
    raise exception 'Service non engagé dans ce dispositif' using errcode = '22023';
  end if;
  if p_kind = 'demande' and coalesce(p_category, '') not in ('moyens', 'operationnelle', 'renfort', 'clarification', 'coordination', 'autre') then
    raise exception 'Nature de la demande obligatoire' using errcode = '22023';
  end if;
  if p_kind in ('annonce', 'message', 'demande') and v_subject is null then raise exception 'Objet obligatoire' using errcode = '22023'; end if;
  v_service := case when v_pref then 'Préfecture' else (select name from public.budget_accounts where id = p_account) end;
  insert into public.crise_messages(dispositif_id, kind, account_id, parent_id, category, subject, body, important, status, from_prefecture, author_id, author_name, author_service)
  values (p_dispositif, p_kind, p_account, case when p_kind = 'reponse' then p_parent end, case when p_kind = 'demande' then p_category end, v_subject, v_body,
    coalesce(p_important, false) and v_pref, case when p_kind = 'demande' then 'attente' end, v_pref, auth.uid(), coalesce(private.actor_name(), 'Inconnu'), v_service)
  returning id into v_id;
  if p_kind = 'reponse' and par.kind = 'demande' then
    update public.crise_messages set status = case when v_pref then 'repondue' else 'attente' end where id = par.id and status <> 'close';
  end if;
  perform private.crise_log(p_dispositif, p_account, p_kind,
    case p_kind when 'annonce' then 'Annonce publiée : ' || v_subject when 'message' then 'Message à ' || v_service || ' : ' || v_subject
      when 'demande' then 'Demande de ' || v_service || ' : ' || v_subject else 'Réponse de ' || v_service || coalesce(' : ' || par.subject, '') end,
    jsonb_build_object('message', v_id, 'important', coalesce(p_important, false) and v_pref));
  if p_kind = 'annonce' then
    for s in select account_id from public.crise_services where dispositif_id = p_dispositif and removed_at is null loop
      perform private.crise_notify_service(s.account_id, private.crise_label(d.type, d.name) || ' — annonce : ' || v_subject, '/crise/' || d.id || '/service/' || s.account_id,
        'crise-ann-' || v_id, case when p_important then 'urgent' else 'high' end);
    end loop;
    perform private.budget_event('crise_annonce', 'crise-ann-' || v_id, null, '/crise/' || d.id,
      jsonb_build_object('type', d.type, 'dispositif', d.name, 'objet', v_subject, 'message', left(v_body, 600)), null);
  elsif v_pref then
    perform private.crise_notify_service(p_account, private.crise_label(d.type, d.name) || ' — ' || case p_kind when 'message' then 'message' else 'réponse' end || ' de la Préfecture'
      || coalesce(' : ' || coalesce(v_subject, par.subject), ''), '/crise/' || d.id || '/service/' || p_account, 'crise-msg-' || v_id);
  else
    perform private.notify_perm('crise.manage', 'crise', private.crise_label(d.type, d.name) || ' — ' || case p_kind when 'demande' then 'demande' else 'réponse' end
      || ' de ' || v_service || coalesce(' : ' || coalesce(v_subject, par.subject), ''), left(v_body, 300), '/crise/' || d.id, 'high', 'crise_messages', v_id::text, 'crise-msg-' || v_id);
    if p_kind = 'demande' then
      perform private.budget_event('crise_demande', 'crise-dem-' || v_id, null, '/crise/' || d.id,
        jsonb_build_object('service', v_service, 'type', d.type, 'dispositif', d.name, 'objet', v_subject, 'message', left(v_body, 600)), null);
    end if;
  end if;
  return v_id;
end $$;

create or replace function public.crise_demande_close(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.crise_messages;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  select * into m from public.crise_messages where id = p_id and kind = 'demande';
  if m.id is null then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  update public.crise_messages set status = 'close' where id = p_id;
  perform private.crise_log(m.dispositif_id, m.account_id, 'demande_close', 'Demande traitée : ' || coalesce(m.subject, ''));
end $$;

-- -----------------------------------------------------------------------------
-- Documents
-- -----------------------------------------------------------------------------
create or replace function public.crise_document_add(p_dispositif uuid, p_mission uuid, p_name text, p_category text, p_path text, p_size bigint, p_mime text, p_accounts uuid[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare d public.crise_dispositifs; v_id uuid; s record;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  d := private.crise_lock(p_dispositif);
  if coalesce(p_path, '') !~ ('^' || p_dispositif || '/[0-9a-f-]{36}/[^/]{1,160}$') then raise exception 'Chemin de fichier invalide' using errcode = '22023'; end if;
  if p_mission is not null and not exists (select 1 from public.crise_missions where id = p_mission and dispositif_id = p_dispositif) then
    raise exception 'Mission introuvable' using errcode = 'P0002';
  end if;
  if coalesce(p_category, 'autre') not in ('arrete', 'note', 'instruction', 'carte', 'administratif', 'consignes', 'annexe', 'autre') then
    raise exception 'Catégorie de document inconnue' using errcode = '22023';
  end if;
  if p_mission is not null then p_accounts := array[(select account_id from public.crise_missions where id = p_mission)]; end if;
  if cardinality(p_accounts) = 0 then p_accounts := null; end if;
  insert into public.crise_documents(dispositif_id, mission_id, name, category, path, size, mime, accounts, created_by_name)
  values (p_dispositif, p_mission, trim(p_name), coalesce(p_category, 'autre'), p_path, p_size, left(p_mime, 120), p_accounts, private.actor_name())
  returning id into v_id;
  perform private.crise_log(p_dispositif, case when cardinality(p_accounts) = 1 then p_accounts[1] end, 'document_ajout', 'Document joint : ' || trim(p_name),
    jsonb_build_object('document', v_id, 'services', p_accounts));
  if d.status = 'actif' then
    for s in select account_id from public.crise_services where dispositif_id = p_dispositif and removed_at is null and (p_accounts is null or account_id = any(p_accounts)) loop
      perform private.crise_notify_service(s.account_id, private.crise_label(d.type, d.name) || ' : nouveau document — ' || trim(p_name),
        '/crise/' || d.id || '/service/' || s.account_id, 'crise-doc-' || v_id, 'normal');
    end loop;
  end if;
  return v_id;
end $$;

create or replace function public.crise_document_remove(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare x public.crise_documents;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  select * into x from public.crise_documents where id = p_id and removed_at is null;
  if x.id is null then raise exception 'Document introuvable' using errcode = 'P0002'; end if;
  update public.crise_documents set removed_at = now(), removed_by_name = private.actor_name() where id = p_id;
  perform private.crise_log(x.dispositif_id, null, 'document_retrait', 'Document retiré : ' || x.name);
end $$;

-- -----------------------------------------------------------------------------
-- Lecture : dispositifs du service (onglet ORSEC / NOVI)
-- -----------------------------------------------------------------------------
create or replace function public.crise_my_dispositifs()
returns table (dispositif_id uuid, account_id uuid, account_name text, ref text, name text, type text, status text, level text, activated_at timestamptz, closed_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select d.id, s.account_id, s.account_name, d.ref, d.name, d.type, d.status, d.level, d.activated_at, d.closed_at
  from public.crise_services s join public.crise_dispositifs d on d.id = s.dispositif_id
  where s.removed_at is null and d.status <> 'preparation' and private.is_budget_member(s.account_id)
  order by (d.status = 'actif') desc, coalesce(d.activated_at, d.created_at) desc
$$;

-- -----------------------------------------------------------------------------
-- Discord
-- -----------------------------------------------------------------------------
insert into public.notification_events(code, category, label, description, variables, default_template, enabled, mention_mode, sort_order) values
 ('crise_activation', 'Gestion de crise', 'Activation d''un dispositif ORSEC / NOVI', 'À chaque service engagé (mention de son rôle, salon du service s''il en a un).',
  '{service,type,dispositif,ref,niveau,zone,lien}', '{mention} 🚨 **{type} — {dispositif}** ({ref}) activé : **{service}** est engagé. Niveau : {niveau} · Zone : {zone}.\n{lien}', true, 'destinataire', 120),
 ('crise_annonce', 'Gestion de crise', 'Annonce préfectorale de crise', 'Annonce publiée à tous les services engagés.', '{type,dispositif,objet,message,lien}',
  '{mention} 📣 **{type} — {dispositif}** : {objet}\n{message}\n{lien}', true, 'aucune', 121),
 ('crise_demande', 'Gestion de crise', 'Demande d''un service à la Préfecture', 'Pour la Préfecture : un service engagé transmet une demande.', '{service,type,dispositif,objet,message,lien}',
  '{mention} **{service}** — demande ({type} {dispositif}) : {objet}\n{message}\n{lien}', true, 'aucune', 122),
 ('crise_cloture', 'Gestion de crise', 'Clôture d''un dispositif', 'Fin du dispositif.', '{type,dispositif,ref,motif,lien}',
  '{mention} ✅ **{type} — {dispositif}** ({ref}) clôturé : {motif}\n{lien}', true, 'aucune', 123)
on conflict (code) do nothing;

-- -----------------------------------------------------------------------------
-- RLS, Realtime, droits d'exécution
-- -----------------------------------------------------------------------------
alter table public.crise_fiches enable row level security;
alter table public.crise_dispositifs enable row level security;
alter table public.crise_services enable row level security;
alter table public.crise_missions enable row level security;
alter table public.crise_rapports enable row level security;
alter table public.crise_messages enable row level security;
alter table public.crise_documents enable row level security;
alter table public.crise_journal enable row level security;

create policy cf_read on public.crise_fiches for select to authenticated using (private.crise_staff() or private.is_budget_member(account_id));
create policy cd_read on public.crise_dispositifs for select to authenticated using (private.can_read_crise(id));
create policy cs_read on public.crise_services for select to authenticated
  using (private.crise_staff() or (removed_at is null and private.crise_service_reader(dispositif_id, account_id)));
create policy cm_read on public.crise_missions for select to authenticated
  using (private.crise_staff() or (removed_at is null and private.crise_service_reader(dispositif_id, account_id)));
create policy cr_read on public.crise_rapports for select to authenticated using (private.crise_staff() or private.crise_service_reader(dispositif_id, account_id));
create policy cmsg_read on public.crise_messages for select to authenticated
  using (private.crise_staff() or (account_id is null and private.can_read_crise(dispositif_id)) or (account_id is not null and private.crise_service_reader(dispositif_id, account_id)));
create policy cdoc_read on public.crise_documents for select to authenticated using (private.can_read_crise_doc(crise_documents));
create policy cj_read on public.crise_journal for select to authenticated
  using (private.crise_staff()
    or (dispositif_id is null and account_id is not null and private.is_budget_member(account_id))
    or (dispositif_id is not null and account_id is null and private.can_read_crise(dispositif_id) and action in ('activation', 'cloture', 'reactivation', 'annonce', 'consignes', 'niveau'))
    or (dispositif_id is not null and account_id is not null and private.crise_service_reader(dispositif_id, account_id)));

create policy crise_files_read on storage.objects for select to authenticated using (bucket_id = 'crise' and private.can_read_crise_file(name));
create policy crise_files_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'crise' and private.crise_manager() and name ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}/[^/]{1,160}$');

grant select on public.crise_fiches, public.crise_dispositifs, public.crise_services, public.crise_missions, public.crise_rapports, public.crise_messages,
  public.crise_documents, public.crise_journal to authenticated;

do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array['crise_dispositifs', 'crise_services', 'crise_missions', 'crise_rapports', 'crise_messages', 'crise_documents'] loop
      execute format('alter publication supabase_realtime add table public.%I', t);
    end loop;
  end if;
end $$;

revoke all on function public.crise_fiche_save(uuid, jsonb), public.crise_fiches_overview(), public.crise_fiche(uuid), public.crise_dispositif_save(uuid, jsonb),
  public.crise_services_set(uuid, uuid[]), public.crise_service_instructions(uuid, uuid, text), public.crise_mission_save(uuid, uuid, uuid, jsonb),
  public.crise_mission_remove(uuid, text), public.crise_mission_status(uuid, text, text), public.crise_activate(uuid),
  public.crise_close(uuid, text, timestamptz, text, text, text), public.crise_bilan_save(uuid, text), public.crise_reactivate(uuid, text),
  public.crise_ack(uuid, uuid), public.crise_mobilisation_declare(uuid, uuid, jsonb), public.crise_rapport_add(uuid, uuid, jsonb),
  public.crise_message_send(uuid, text, uuid, uuid, text, text, text, boolean), public.crise_demande_close(uuid),
  public.crise_document_add(uuid, uuid, text, text, text, bigint, text, uuid[]), public.crise_document_remove(uuid), public.crise_my_dispositifs() from public, anon;
grant execute on function public.crise_fiche_save(uuid, jsonb), public.crise_fiches_overview(), public.crise_fiche(uuid), public.crise_dispositif_save(uuid, jsonb),
  public.crise_services_set(uuid, uuid[]), public.crise_service_instructions(uuid, uuid, text), public.crise_mission_save(uuid, uuid, uuid, jsonb),
  public.crise_mission_remove(uuid, text), public.crise_mission_status(uuid, text, text), public.crise_activate(uuid),
  public.crise_close(uuid, text, timestamptz, text, text, text), public.crise_bilan_save(uuid, text), public.crise_reactivate(uuid, text),
  public.crise_ack(uuid, uuid), public.crise_mobilisation_declare(uuid, uuid, jsonb), public.crise_rapport_add(uuid, uuid, jsonb),
  public.crise_message_send(uuid, text, uuid, uuid, text, text, text, boolean), public.crise_demande_close(uuid),
  public.crise_document_add(uuid, uuid, text, text, text, bigint, text, uuid[]), public.crise_document_remove(uuid), public.crise_my_dispositifs() to authenticated;
