-- =============================================================================
-- 0011 — Espace Sécurité (§22 à §28) : fiches visiteurs, registre des entrées
-- et sorties, signalements et alerte rouge, objets consignés et restitution,
-- incidents, notes de sécurité, rapprochement contrôlé des fiches.
-- =============================================================================

-- Normalisation des noms pour la comparaison (casse, accents, ponctuation).
create or replace function private.norm_name(p text)
returns text language sql immutable as $$
  select regexp_replace(lower(translate(coalesce(p, ''),
    'àâäáãåéèêëíìîïóòôöõúùûüçñÀÂÄÁÃÅÉÈÊËÍÌÎÏÓÒÔÖÕÚÙÛÜÇÑ', 'aaaaaaeeeeiiiiooooouuuucnAAAAAAEEEEIIIIOOOOOUUUUCN')), '[^a-z]', '', 'g')
$$;

-- -----------------------------------------------------------------------------
-- Fiches visiteurs (§26) — jamais fusionnées automatiquement
-- -----------------------------------------------------------------------------
create table public.visitors (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  last_name text not null check (length(trim(last_name)) between 1 and 80),
  first_name text,
  birth_date date check (birth_date is null or birth_date between date '1900-01-01' and current_date),
  discord_id text check (discord_id is null or discord_id ~ '^[0-9]{5,25}$'),
  organization text,
  quality text,
  merged_into uuid references public.visitors(id),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index visitors_name_idx on public.visitors(private.norm_name(last_name));
create trigger visitors_nodelete before delete on public.visitors for each row execute function private.forbid_delete();

create table public.visitor_merges (
  id bigint generated always as identity primary key,
  kept_id uuid not null references public.visitors(id),
  merged_id uuid not null references public.visitors(id),
  moved_visits uuid[] not null default '{}',
  reason text not null,
  actor_id uuid references public.profiles(id), actor_name text,
  at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Signalements (§23), niveaux configurables
-- -----------------------------------------------------------------------------
create table public.watchlist_levels (
  code text primary key check (code ~ '^[a-z_]+$'),
  label text not null,
  severity int not null,
  active boolean not null default true
);
insert into public.watchlist_levels(code, label, severity) values
  ('information', 'Information', 1), ('vigilance', 'Vigilance', 2), ('actif', 'Signalement actif', 3), ('prioritaire', 'Alerte prioritaire', 4);

create table public.watchlist_entries (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  last_name text not null,
  first_name text,
  birth_date date,
  discord_id text check (discord_id is null or discord_id ~ '^[0-9]{5,25}$'),
  aliases text[] not null default '{}',
  level text not null references public.watchlist_levels(code),
  reason text not null,
  instructions text,
  status text not null default 'a_valider' check (status in ('a_valider', 'actif', 'leve', 'expire', 'rejete')),
  valid_until date,
  created_by uuid references public.profiles(id), created_by_name text, created_at timestamptz not null default now(),
  validated_by uuid references public.profiles(id), validated_at timestamptz,
  closed_by uuid references public.profiles(id), closed_at timestamptz, close_reason text
);
create trigger watchlist_nodelete before delete on public.watchlist_entries for each row execute function private.forbid_delete();
create table public.watchlist_history (
  id bigint generated always as identity primary key,
  entry_id uuid not null references public.watchlist_entries(id),
  action text not null, before jsonb, after jsonb, reason text,
  actor_id uuid references public.profiles(id), actor_name text, at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Registre des visites (§22, §25)
-- -----------------------------------------------------------------------------
create table public.visits (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  visitor_id uuid not null references public.visitors(id),
  kind text not null check (kind in ('rendez_vous', 'spontane')),
  status text not null default 'present' check (status in ('present', 'sorti', 'annule')),
  -- Identité telle que relevée à l'entrée (instantané)
  last_name text not null, first_name text, birth_date date, discord_id text, organization text, quality text,
  reason text not null,
  requested_agent_id uuid references public.agents(id),
  requested_service_id uuid references public.services(id),
  appointment_id uuid references public.appointments(id),
  expected_visitor_id uuid references public.expected_visitors(id),
  arrived_at timestamptz not null default now(),
  registered_by uuid references public.profiles(id), registered_by_name text,
  notes text,
  match_status text not null default 'aucun' check (match_status in ('aucun', 'a_verifier', 'confirme')),
  alert_entry_id uuid references public.watchlist_entries(id),
  departed_at timestamptz,
  departed_by uuid references public.profiles(id), departed_by_name text,
  exit_observations text,
  cancel_reason text,
  created_at timestamptz not null default now(),
  check (departed_at is null or departed_at >= arrived_at)
);
create index visits_visitor_idx on public.visits(visitor_id, arrived_at desc);
create index visits_status_idx on public.visits(status, arrived_at desc);
create trigger visits_nodelete before delete on public.visits for each row execute function private.forbid_delete();

-- Consultations des signalements et décisions (journal)
create table public.watchlist_checks (
  id bigint generated always as identity primary key,
  visit_id uuid references public.visits(id),
  entry_id uuid not null references public.watchlist_entries(id),
  match text not null check (match in ('confirmee', 'a_verifier')),
  criteria text[] not null,
  decision text check (decision in ('confirmee', 'ecartee')),
  decision_reason text,
  decided_by uuid references public.profiles(id), decided_by_name text, decided_at timestamptz,
  created_at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Objets consignés (§24) et incidents
-- -----------------------------------------------------------------------------
create table public.security_incidents (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  kind text not null check (kind in ('objet_non_restitue', 'restitution_partielle', 'contestation', 'perte', 'comportement', 'autre')),
  title text not null,
  description text not null,
  visit_id uuid references public.visits(id),
  status text not null default 'ouvert' check (status in ('ouvert', 'clos')),
  resolution text,
  created_by uuid references public.profiles(id), created_by_name text, created_at timestamptz not null default now(),
  closed_by uuid references public.profiles(id), closed_at timestamptz
);
create trigger incidents_nodelete before delete on public.security_incidents for each row execute function private.forbid_delete();

create table public.visit_items (
  id uuid primary key default gen_random_uuid(),
  visit_id uuid not null references public.visits(id),
  receipt text not null unique,
  item_type text not null,
  description text not null,
  brand text,
  quantity int not null default 1 check (quantity between 1 and 1000),
  condition text,
  storage_location text,
  notes text,
  status text not null default 'consigne' check (status in ('consigne', 'a_restituer', 'restitue', 'restitue_partiel', 'non_restitue', 'conteste', 'incident')),
  deposited_at timestamptz not null default now(),
  deposited_by uuid references public.profiles(id), deposited_by_name text,
  returned_at timestamptz, returned_by uuid references public.profiles(id), returned_by_name text, return_note text,
  incident_id uuid references public.security_incidents(id)
);
create trigger visit_items_nodelete before delete on public.visit_items for each row execute function private.forbid_delete();
create table public.visit_item_history (
  id bigint generated always as identity primary key,
  item_id uuid not null references public.visit_items(id),
  from_status text, to_status text not null, note text,
  actor_id uuid references public.profiles(id), actor_name text, at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- Notes de sécurité (§27) : jamais modifiées, corrections chaînées
-- -----------------------------------------------------------------------------
create table public.security_notes (
  id uuid primary key default gen_random_uuid(),
  visitor_id uuid references public.visitors(id),
  visit_id uuid references public.visits(id),
  appointment_id uuid references public.appointments(id),
  incident_id uuid references public.security_incidents(id),
  category text not null check (category in ('observation', 'comportement', 'consigne', 'controle', 'autre')),
  confidentiality text not null default 'standard' check (confidentiality in ('standard', 'restreint')),
  body text not null check (length(trim(body)) > 0),
  corrects_id uuid references public.security_notes(id),
  correction_reason text,
  author_id uuid references public.profiles(id), author_name text not null,
  created_at timestamptz not null default now(),
  check (num_nonnulls(visitor_id, visit_id, appointment_id, incident_id) >= 1),
  check (corrects_id is null or coalesce(trim(correction_reason), '') <> '')
);
create trigger security_notes_nodelete before delete on public.security_notes for each row execute function private.forbid_delete();
create trigger security_notes_noupdate before update on public.security_notes for each row execute function private.forbid_update();

-- =============================================================================
-- Correspondances (§22, §23) : plusieurs éléments ; le nom seul n'est jamais certain.
-- =============================================================================
create or replace function private.match_identity(p_last text, p_first text, p_birth date, p_discord text,
  c_last text, c_first text, c_birth date, c_discord text, c_aliases text[] default '{}')
returns jsonb language plpgsql immutable as $$
declare v_crit text[] := '{}'; v_name boolean; v_first_ok boolean;
begin
  if p_discord is not null and c_discord is not null then
    if p_discord = c_discord then return jsonb_build_object('match', 'confirmee', 'criteria', array['identifiant Discord']); end if;
  end if;
  v_name := private.norm_name(p_last) <> '' and (private.norm_name(p_last) = private.norm_name(c_last)
    or private.norm_name(p_last) = any(select private.norm_name(x) from unnest(coalesce(c_aliases, '{}')) x));
  if not v_name then return null; end if;
  v_crit := array['nom'];
  v_first_ok := p_first is null or c_first is null or private.norm_name(p_first) = private.norm_name(c_first);
  if not v_first_ok then return null; end if;
  if p_first is not null and c_first is not null then v_crit := array_append(v_crit, 'prénom'); end if;
  if p_birth is not null and c_birth is not null then
    if p_birth <> c_birth then return null; end if;
    v_crit := array_append(v_crit, 'date de naissance');
    if p_first is not null and c_first is not null then return jsonb_build_object('match', 'confirmee', 'criteria', v_crit); end if;
  end if;
  return jsonb_build_object('match', 'a_verifier', 'criteria', v_crit);
end $$;

-- Contrôle à l'entrée : rendez-vous prévus et signalements actifs (ces derniers
-- uniquement pour les agents habilités). Plusieurs candidats → « à vérifier ».
create or replace function public.security_lookup(p_last text, p_first text, p_birth date, p_discord text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_appts jsonb; v_watch jsonb := '[]'::jsonb; v_can_watch boolean := private.has_perm('security.watchlist');
begin
  perform private.require_perm('security.visitors');
  if coalesce(trim(p_last), '') = '' and p_discord is null then raise exception 'Nom ou identifiant Discord requis' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(x order by x ->> 'expected_at'), '[]'::jsonb) into v_appts from (
    select jsonb_build_object('expected_visitor_id', ev.id, 'appointment_id', ev.appointment_id, 'expected_at', ev.expected_at,
      'host_name', ev.host_name, 'service_name', ev.service_name, 'authorized_reason', ev.authorized_reason, 'visitor', ev.visitor_first_name || ' ' || ev.visitor_last_name,
      'status', ev.status) || m as x
    from public.expected_visitors ev
    cross join lateral (select private.match_identity(p_last, p_first, p_birth, p_discord, ev.visitor_last_name, ev.visitor_first_name, ev.visitor_birth_date, ev.visitor_discord_id) m) mm
    where m is not null and ev.status = 'attendu'
      and ev.expected_at between now() - interval '12 hours' and now() + interval '12 hours'
  ) q;
  if v_can_watch then
    select coalesce(jsonb_agg(x order by (x ->> 'severity')::int desc), '[]'::jsonb) into v_watch from (
      select jsonb_build_object('entry_id', w.id, 'ref', w.ref, 'level', w.level, 'level_label', l.label, 'severity', l.severity,
        'name', coalesce(w.first_name || ' ', '') || w.last_name, 'birth_date', w.birth_date, 'reason', w.reason, 'instructions', w.instructions,
        'valid_until', w.valid_until) || m as x
      from public.watchlist_entries w join public.watchlist_levels l on l.code = w.level
      cross join lateral (select private.match_identity(p_last, p_first, p_birth, p_discord, w.last_name, w.first_name, w.birth_date, w.discord_id, w.aliases) m) mm
      where m is not null and w.status = 'actif' and (w.valid_until is null or w.valid_until >= current_date)
    ) q;
  end if;
  -- Plusieurs rendez-vous candidats : aucun n'est certain.
  if jsonb_array_length(v_appts) > 1 then
    select jsonb_agg(e || '{"match":"a_verifier"}') into v_appts from jsonb_array_elements(v_appts) e;
  end if;
  return jsonb_build_object('appointments', v_appts, 'watchlist', v_watch, 'watchlist_checked', v_can_watch,
    'red_alert', exists (select 1 from jsonb_array_elements(v_watch) e where e ->> 'match' = 'confirmee'),
    'to_verify', exists (select 1 from jsonb_array_elements(v_watch) e where e ->> 'match' = 'a_verifier'));
end $$;

-- =============================================================================
-- RPC registre
-- =============================================================================
create or replace function private.notify_host_agent(p_agent uuid, p_title text, p_link text, p_entity_id text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select p.id into v from public.agents a join public.profiles p on p.discord_id = a.discord_id where a.id = p_agent and p.status = 'approved';
  if v is not null then perform private.notify(v, 'securite', p_title, null, p_link, 'normal', 'visits', p_entity_id); end if;
end $$;

-- p_data : visitor_id?, last_name, first_name, birth_date, discord_id, organization, quality, reason,
--          requested_agent_id, requested_service_id, expected_visitor_id, notes
create or replace function public.security_register_arrival(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_visitor uuid := nullif(p_data ->> 'visitor_id', '')::uuid; v_visit public.visits; v_lookup jsonb; v_ev public.expected_visitors; w jsonb;
  v_match text := 'aucun'; v_alert uuid;
begin
  perform private.require_perm('security.visitors');
  if coalesce(trim(p_data ->> 'last_name'), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if coalesce(trim(p_data ->> 'reason'), '') = '' then raise exception 'Motif de visite obligatoire' using errcode = '22023'; end if;
  if nullif(p_data ->> 'expected_visitor_id', '') is not null then
    select * into v_ev from public.expected_visitors where id = (p_data ->> 'expected_visitor_id')::uuid and status = 'attendu' for update;
    if v_ev.id is null then raise exception 'Visiteur attendu introuvable ou déjà traité' using errcode = 'P0002'; end if;
  end if;
  if v_visitor is null then
    insert into public.visitors(ref, last_name, first_name, birth_date, discord_id, organization, quality, created_by)
    values (private.new_ref('VIS'), trim(p_data ->> 'last_name'), nullif(trim(p_data ->> 'first_name'), ''), nullif(p_data ->> 'birth_date', '')::date,
      nullif(p_data ->> 'discord_id', ''), nullif(trim(p_data ->> 'organization'), ''), nullif(trim(p_data ->> 'quality'), ''), auth.uid())
    returning id into v_visitor;
  elsif exists (select 1 from public.visitors where id = v_visitor and merged_into is not null) then
    raise exception 'Cette fiche a été rapprochée d''une autre fiche' using errcode = '22023';
  end if;

  insert into public.visits(ref, visitor_id, kind, last_name, first_name, birth_date, discord_id, organization, quality, reason,
    requested_agent_id, requested_service_id, appointment_id, expected_visitor_id, registered_by, registered_by_name, notes)
  values (private.new_ref('ENT'), v_visitor, case when v_ev.id is not null then 'rendez_vous' else 'spontane' end,
    trim(p_data ->> 'last_name'), nullif(trim(p_data ->> 'first_name'), ''), nullif(p_data ->> 'birth_date', '')::date,
    nullif(p_data ->> 'discord_id', ''), nullif(trim(p_data ->> 'organization'), ''), nullif(trim(p_data ->> 'quality'), ''), trim(p_data ->> 'reason'),
    nullif(p_data ->> 'requested_agent_id', '')::uuid, nullif(p_data ->> 'requested_service_id', '')::uuid, v_ev.appointment_id, v_ev.id,
    auth.uid(), private.actor_name(), nullif(trim(p_data ->> 'notes'), ''))
  returning * into v_visit;
  if v_ev.id is not null then
    update public.expected_visitors set status = 'arrive', updated_at = now() where id = v_ev.id;
    insert into public.expected_visitor_history(expected_visitor_id, change, after) values (v_ev.id, 'arrivee', jsonb_build_object('visit', v_visit.ref));
  end if;

  -- Contrôle des signalements, réalisé côté serveur quel que soit l'agent (journalisé),
  -- résultat visible uniquement des personnes habilitées.
  for w in select jsonb_build_object('entry_id', e.id) || m from public.watchlist_entries e
    cross join lateral (select private.match_identity(v_visit.last_name, v_visit.first_name, v_visit.birth_date, v_visit.discord_id,
      e.last_name, e.first_name, e.birth_date, e.discord_id, e.aliases) m) mm
    where m is not null and e.status = 'actif' and (e.valid_until is null or e.valid_until >= current_date)
  loop
    insert into public.watchlist_checks(visit_id, entry_id, match, criteria)
    values (v_visit.id, (w ->> 'entry_id')::uuid, w ->> 'match', array(select jsonb_array_elements_text(w -> 'criteria')));
    if w ->> 'match' = 'confirmee' then v_match := 'confirme'; v_alert := (w ->> 'entry_id')::uuid;
    elsif v_match = 'aucun' then v_match := 'a_verifier'; end if;
  end loop;
  if v_match <> 'aucun' then
    update public.visits set match_status = v_match, alert_entry_id = v_alert where id = v_visit.id;
    perform private.notify_perm('security.watchlist', 'securite',
      case when v_match = 'confirme' then 'ALERTE ROUGE — personne signalée à l''accueil (' || v_visit.ref || ')'
           else 'Correspondance à vérifier à l''accueil (' || v_visit.ref || ')' end,
      null, '/securite/registre?visite=' || v_visit.id, 'urgent', 'visits', v_visit.id::text, 'watch-' || v_visit.id);
  end if;

  perform private.audit('visit_arrival', 'visits', v_visit.id::text, null, to_jsonb(v_visit), 'securite');
  if v_visit.requested_agent_id is not null or v_ev.appointment_id is not null then
    perform private.notify_host_agent(coalesce(v_visit.requested_agent_id, (select host_agent_id from public.appointments where id = v_ev.appointment_id)),
      'Votre visiteur est arrivé : ' || coalesce(v_visit.first_name || ' ', '') || v_visit.last_name, '/calendrier', v_visit.id::text);
  end if;
  return jsonb_build_object('visit_id', v_visit.id, 'ref', v_visit.ref, 'visitor_id', v_visitor, 'match_status', v_match);
end $$;

-- Le visiteur attendu ne s'est pas présenté.
create or replace function public.security_mark_absent(p_expected uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare ev public.expected_visitors;
begin
  perform private.require_perm('security.visitors');
  select * into ev from public.expected_visitors where id = p_expected and status = 'attendu' for update;
  if ev.id is null then raise exception 'Visiteur attendu introuvable ou déjà traité' using errcode = 'P0002'; end if;
  if ev.appointment_id is not null then
    update public.appointments set status = 'absent' where id = ev.appointment_id and status in ('prevu', 'confirme');
    insert into public.appointment_history(appointment_id, action, after, reason, actor_id, actor_name)
    values (ev.appointment_id, 'statut', '{"status":"absent"}', coalesce(p_reason, 'Absent au rendez-vous (Sécurité)'), auth.uid(), private.actor_name());
  end if;
  update public.expected_visitors set status = 'absent', updated_at = now() where id = p_expected;
  perform private.audit('visitor_absent', 'expected_visitors', p_expected::text, null, null, 'securite', p_reason);
end $$;

create or replace function public.security_cancel_entry(p_visit uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('security.visitors');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if exists (select 1 from public.visit_items where visit_id = p_visit and status in ('consigne', 'a_restituer')) then
    raise exception 'Des objets sont encore consignés : enregistrer leur restitution' using errcode = '22023';
  end if;
  update public.visits set status = 'annule', cancel_reason = p_reason where id = p_visit and status = 'present';
  if not found then raise exception 'Entrée introuvable ou déjà clôturée' using errcode = 'P0002'; end if;
  perform private.audit('visit_cancel', 'visits', p_visit::text, null, null, 'securite', p_reason);
end $$;

-- Décision humaine sur une correspondance (§22-23), journalisée.
create or replace function public.security_resolve_match(p_check bigint, p_decision text, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.watchlist_checks;
begin
  perform private.require_perm('security.watchlist');
  if p_decision not in ('confirmee', 'ecartee') or coalesce(trim(p_reason), '') = '' then
    raise exception 'Décision (confirmée/écartée) et motif obligatoires' using errcode = '22023';
  end if;
  select * into c from public.watchlist_checks where id = p_check for update;
  if c.id is null then raise exception 'Vérification introuvable' using errcode = 'P0002'; end if;
  update public.watchlist_checks set decision = p_decision, decision_reason = p_reason, decided_by = auth.uid(),
    decided_by_name = private.actor_name(), decided_at = now() where id = p_check;
  if p_decision = 'confirmee' then
    update public.visits set match_status = 'confirme', alert_entry_id = c.entry_id where id = c.visit_id;
  elsif not exists (select 1 from public.watchlist_checks where visit_id = c.visit_id and id <> p_check and coalesce(decision, match) = 'confirmee')
     and not exists (select 1 from public.watchlist_checks where visit_id = c.visit_id and id <> p_check and decision is null) then
    update public.visits set match_status = 'aucun', alert_entry_id = null where id = c.visit_id;
  end if;
  perform private.audit('watchlist_decision', 'watchlist_checks', p_check::text, to_jsonb(c), jsonb_build_object('decision', p_decision), 'securite', p_reason);
end $$;

-- =============================================================================
-- Objets consignés
-- =============================================================================
create or replace function public.security_deposit_item(p_visit uuid, p_data jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_ref text;
begin
  perform private.require_perm('security.items');
  if not exists (select 1 from public.visits where id = p_visit and status = 'present') then
    raise exception 'Le visiteur doit être présent pour consigner un objet' using errcode = '22023';
  end if;
  if coalesce(trim(p_data ->> 'item_type'), '') = '' or coalesce(trim(p_data ->> 'description'), '') = '' then
    raise exception 'Type et description de l''objet obligatoires' using errcode = '22023';
  end if;
  v_ref := private.new_ref('CSG');
  insert into public.visit_items(visit_id, receipt, item_type, description, brand, quantity, condition, storage_location, notes,
    deposited_by, deposited_by_name)
  values (p_visit, v_ref, trim(p_data ->> 'item_type'), trim(p_data ->> 'description'), nullif(trim(p_data ->> 'brand'), ''),
    coalesce((p_data ->> 'quantity')::int, 1), nullif(trim(p_data ->> 'condition'), ''), nullif(trim(p_data ->> 'storage_location'), ''),
    nullif(trim(p_data ->> 'notes'), ''), auth.uid(), private.actor_name()) returning id into v;
  insert into public.visit_item_history(item_id, to_status, note, actor_id, actor_name) values (v, 'consigne', 'Dépôt ' || v_ref, auth.uid(), private.actor_name());
  perform private.audit('item_deposit', 'visit_items', v::text, null, p_data, 'securite');
  perform private.notify_perm('security.items', 'securite', 'Objet consigné ' || v_ref || ' : ' || (p_data ->> 'item_type'), null,
    '/securite/registre?visite=' || p_visit, 'low', 'visit_items', v::text, 'item-' || v);
  return v;
end $$;

-- Sortie : chaque objet consigné doit recevoir un statut de restitution.
-- p_items : [{ item_id, outcome: rendu|partiel|non_rendu|incident|conteste, reason }]
create or replace function public.security_checkout(p_visit uuid, p_observations text, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.visits; it public.visit_items; x jsonb; v_status text; v_inc uuid; v_incidents uuid[] := '{}';
begin
  perform private.require_perm('security.visitors');
  select * into v from public.visits where id = p_visit for update;
  if v.id is null or v.status <> 'present' then raise exception 'Visiteur introuvable ou déjà sorti' using errcode = '22023'; end if;
  for it in select * from public.visit_items where visit_id = p_visit and status in ('consigne', 'a_restituer') for update loop
    select e into x from jsonb_array_elements(coalesce(p_items, '[]')) e where (e ->> 'item_id')::uuid = it.id;
    if x is null or coalesce(x ->> 'outcome', '') = '' then
      raise exception 'Statut de restitution manquant pour l''objet % (%)', it.receipt, it.item_type using errcode = '22023';
    end if;
    if not private.has_perm('security.items') then raise exception 'Permission refusée : security.items' using errcode = '42501'; end if;
    v_status := case x ->> 'outcome' when 'rendu' then 'restitue' when 'partiel' then 'restitue_partiel' when 'non_rendu' then 'non_restitue'
      when 'incident' then 'incident' when 'conteste' then 'conteste' end;
    if v_status is null then raise exception 'Statut de restitution invalide : %', x ->> 'outcome' using errcode = '22023'; end if;
    v_inc := null;
    if v_status <> 'restitue' then
      if coalesce(trim(x ->> 'reason'), '') = '' then
        raise exception 'Motif obligatoire pour l''objet % non restitué intégralement', it.receipt using errcode = '22023';
      end if;
      insert into public.security_incidents(ref, kind, title, description, visit_id, created_by, created_by_name)
      values (private.new_ref('INC'), case v_status when 'non_restitue' then 'objet_non_restitue' when 'restitue_partiel' then 'restitution_partielle'
        when 'conteste' then 'contestation' else 'autre' end,
        'Objet ' || it.receipt || ' — ' || it.item_type, x ->> 'reason', p_visit, auth.uid(), private.actor_name())
      returning id into v_inc;
      v_incidents := v_incidents || v_inc;
    end if;
    update public.visit_items set status = v_status, returned_at = case when v_status in ('restitue', 'restitue_partiel') then now() end,
      returned_by = auth.uid(), returned_by_name = private.actor_name(), return_note = nullif(trim(x ->> 'reason'), ''), incident_id = v_inc
    where id = it.id;
    insert into public.visit_item_history(item_id, from_status, to_status, note, actor_id, actor_name)
    values (it.id, it.status, v_status, x ->> 'reason', auth.uid(), private.actor_name());
  end loop;
  update public.visits set status = 'sorti', departed_at = now(), departed_by = auth.uid(), departed_by_name = private.actor_name(),
    exit_observations = nullif(trim(p_observations), '') where id = p_visit;
  perform private.audit('visit_checkout', 'visits', p_visit::text, null, jsonb_build_object('items', p_items, 'incidents', v_incidents), 'securite');
  if array_length(v_incidents, 1) > 0 then
    perform private.notify_perm('security.visitors', 'securite', 'Incident : objet non restitué (' || v.ref || ')', null,
      '/securite/registre?visite=' || p_visit, 'high', 'visits', p_visit::text, 'incident-' || p_visit);
  end if;
  if v.requested_agent_id is not null then
    perform private.notify_host_agent(v.requested_agent_id, 'Votre visiteur est sorti : ' || v.last_name, '/calendrier', p_visit::text);
  end if;
  return jsonb_build_object('incidents', to_jsonb(v_incidents));
end $$;

create or replace function public.security_incident_create(p_kind text, p_title text, p_description text, p_visit uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  perform private.require_perm('security.visitors');
  insert into public.security_incidents(ref, kind, title, description, visit_id, created_by, created_by_name)
  values (private.new_ref('INC'), p_kind, p_title, p_description, p_visit, auth.uid(), private.actor_name()) returning id into v;
  perform private.audit('incident_create', 'security_incidents', v::text, null, jsonb_build_object('kind', p_kind, 'title', p_title), 'securite');
  perform private.notify_perm('security.visitors', 'securite', 'Incident déclaré : ' || p_title, null, '/securite/incidents', 'high', 'security_incidents', v::text, 'inc-' || v);
  return v;
end $$;

create or replace function public.security_incident_close(p_id uuid, p_resolution text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('security.visitors');
  if coalesce(trim(p_resolution), '') = '' then raise exception 'Résolution obligatoire' using errcode = '22023'; end if;
  update public.security_incidents set status = 'clos', resolution = p_resolution, closed_by = auth.uid(), closed_at = now() where id = p_id and status = 'ouvert';
  if not found then raise exception 'Incident introuvable ou déjà clos' using errcode = 'P0002'; end if;
  perform private.audit('incident_close', 'security_incidents', p_id::text, null, null, 'securite', p_resolution);
end $$;

-- =============================================================================
-- Signalements
-- =============================================================================
create or replace function public.watchlist_save(p_id uuid, p_data jsonb, p_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare old public.watchlist_entries; v public.watchlist_entries;
begin
  perform private.require_perm('security.watchlist_write');
  if coalesce(trim(p_data ->> 'last_name'), '') = '' or coalesce(trim(p_data ->> 'reason'), '') = '' then
    raise exception 'Nom et motif obligatoires' using errcode = '22023';
  end if;
  if not exists (select 1 from public.watchlist_levels where code = p_data ->> 'level' and active) then raise exception 'Niveau inconnu' using errcode = '22023'; end if;
  if p_id is null then
    insert into public.watchlist_entries(ref, last_name, first_name, birth_date, discord_id, aliases, level, reason, instructions, valid_until, created_by, created_by_name)
    values (private.new_ref('SIG'), trim(p_data ->> 'last_name'), nullif(trim(p_data ->> 'first_name'), ''), nullif(p_data ->> 'birth_date', '')::date,
      nullif(p_data ->> 'discord_id', ''), coalesce(array(select jsonb_array_elements_text(p_data -> 'aliases')), '{}'), p_data ->> 'level',
      trim(p_data ->> 'reason'), nullif(trim(p_data ->> 'instructions'), ''), nullif(p_data ->> 'valid_until', '')::date, auth.uid(), private.actor_name())
    returning * into v;
    insert into public.watchlist_history(entry_id, action, after, actor_id, actor_name) values (v.id, 'creation', to_jsonb(v), auth.uid(), private.actor_name());
    perform private.notify_perm('security.watchlist_write', 'securite', 'Signalement ' || v.ref || ' à valider', null, '/securite/signalements', 'normal', 'watchlist_entries', v.id::text, 'sig-' || v.id);
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de modification obligatoire' using errcode = '22023'; end if;
    select * into old from public.watchlist_entries where id = p_id for update;
    if old.id is null or old.status not in ('a_valider', 'actif') then raise exception 'Signalement introuvable ou clos' using errcode = '22023'; end if;
    update public.watchlist_entries set last_name = trim(p_data ->> 'last_name'), first_name = nullif(trim(p_data ->> 'first_name'), ''),
      birth_date = nullif(p_data ->> 'birth_date', '')::date, discord_id = nullif(p_data ->> 'discord_id', ''),
      aliases = coalesce(array(select jsonb_array_elements_text(p_data -> 'aliases')), '{}'), level = p_data ->> 'level', reason = trim(p_data ->> 'reason'),
      instructions = nullif(trim(p_data ->> 'instructions'), ''), valid_until = nullif(p_data ->> 'valid_until', '')::date
    where id = p_id returning * into v;
    insert into public.watchlist_history(entry_id, action, before, after, reason, actor_id, actor_name) values (v.id, 'modification', to_jsonb(old), to_jsonb(v), p_reason, auth.uid(), private.actor_name());
  end if;
  perform private.audit(case when p_id is null then 'watchlist_create' else 'watchlist_update' end, 'watchlist_entries', v.id::text, to_jsonb(old), to_jsonb(v), 'securite', p_reason);
  return v.id;
end $$;

-- Validation par une autre personne que l'auteur ; levée et rejet motivés.
create or replace function public.watchlist_transition(p_id uuid, p_action text, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare w public.watchlist_entries; v_to text;
begin
  perform private.require_perm('security.watchlist_write');
  select * into w from public.watchlist_entries where id = p_id for update;
  if w.id is null then raise exception 'Signalement introuvable' using errcode = 'P0002'; end if;
  if p_action = 'valider' then
    if w.status <> 'a_valider' then raise exception 'Ce signalement n''est pas à valider' using errcode = '22023'; end if;
    if w.created_by = auth.uid() then raise exception 'La validation doit être faite par une autre personne que l''auteur' using errcode = '42501'; end if;
    v_to := 'actif';
    update public.watchlist_entries set status = 'actif', validated_by = auth.uid(), validated_at = now() where id = p_id;
  elsif p_action in ('lever', 'rejeter') then
    if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
    if (p_action = 'lever' and w.status <> 'actif') or (p_action = 'rejeter' and w.status <> 'a_valider') then
      raise exception 'Action impossible dans l''état actuel' using errcode = '22023';
    end if;
    v_to := case p_action when 'lever' then 'leve' else 'rejete' end;
    update public.watchlist_entries set status = v_to, closed_by = auth.uid(), closed_at = now(), close_reason = p_reason where id = p_id;
  else raise exception 'Action inconnue' using errcode = '22023'; end if;
  insert into public.watchlist_history(entry_id, action, before, after, reason, actor_id, actor_name)
  values (p_id, p_action, jsonb_build_object('status', w.status), jsonb_build_object('status', v_to), p_reason, auth.uid(), private.actor_name());
  perform private.audit('watchlist_' || p_action, 'watchlist_entries', p_id::text, jsonb_build_object('status', w.status), jsonb_build_object('status', v_to), 'securite', p_reason);
end $$;

-- Expiration automatique (appelée par fiscal_tick/cron ou à la demande).
create or replace function public.watchlist_expire()
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  with x as (update public.watchlist_entries set status = 'expire', closed_at = now(), close_reason = 'Date de fin atteinte'
             where status = 'actif' and valid_until < current_date returning id)
  insert into public.watchlist_history(entry_id, action, after) select id, 'expiration', '{"status":"expire"}' from x;
  get diagnostics n = row_count;
  return n;
end $$;

-- =============================================================================
-- Notes et rapprochement
-- =============================================================================
create or replace function public.security_note_add(p_target text, p_target_id uuid, p_category text, p_confidentiality text, p_body text,
  p_corrects uuid default null, p_correction_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; o public.security_notes;
begin
  perform private.require_perm('security.notes');
  if p_confidentiality = 'restreint' and not private.has_perm('security.watchlist') then
    raise exception 'Les notes restreintes sont réservées aux agents habilités aux signalements' using errcode = '42501';
  end if;
  if p_corrects is not null then
    select * into o from public.security_notes where id = p_corrects;
    if o.id is null then raise exception 'Note corrigée introuvable' using errcode = 'P0002'; end if;
    if coalesce(trim(p_correction_reason), '') = '' then raise exception 'Motif de correction obligatoire' using errcode = '22023'; end if;
    p_target := case when o.visitor_id is not null then 'visitor' when o.visit_id is not null then 'visit'
                     when o.appointment_id is not null then 'appointment' else 'incident' end;
    p_target_id := coalesce(o.visitor_id, o.visit_id, o.appointment_id, o.incident_id);
  end if;
  insert into public.security_notes(visitor_id, visit_id, appointment_id, incident_id, category, confidentiality, body, corrects_id, correction_reason, author_id, author_name)
  values (case when p_target = 'visitor' then p_target_id end, case when p_target = 'visit' then p_target_id end,
    case when p_target = 'appointment' then p_target_id end, case when p_target = 'incident' then p_target_id end,
    p_category, coalesce(p_confidentiality, 'standard'), p_body, p_corrects, p_correction_reason, auth.uid(), private.actor_name())
  returning id into v;
  perform private.audit(case when p_corrects is null then 'security_note_add' else 'security_note_correct' end, 'security_notes', v::text,
    case when o.id is not null then to_jsonb(o) end, jsonb_build_object('category', p_category, 'confidentiality', p_confidentiality), 'securite', p_correction_reason);
  return v;
end $$;

create or replace function public.visitor_merge(p_keep uuid, p_merge uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_moved uuid[];
begin
  perform private.require_perm('security.watchlist_write');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif de rapprochement obligatoire' using errcode = '22023'; end if;
  if p_keep = p_merge then raise exception 'Deux fiches distinctes sont requises' using errcode = '22023'; end if;
  if exists (select 1 from public.visitors where id in (p_keep, p_merge) and merged_into is not null) then
    raise exception 'Une des fiches a déjà été rapprochée' using errcode = '22023';
  end if;
  with m as (update public.visits set visitor_id = p_keep where visitor_id = p_merge returning id) select coalesce(array_agg(id), '{}') into v_moved from m;
  -- Les notes restent attachées à leur fiche d'origine (historique) ; la fiche fusionnée pointe vers la fiche conservée.
  update public.visitors set merged_into = p_keep where id = p_merge;
  insert into public.visitor_merges(kept_id, merged_id, moved_visits, reason, actor_id, actor_name)
  values (p_keep, p_merge, v_moved, p_reason, auth.uid(), private.actor_name());
  perform private.audit('visitor_merge', 'visitors', p_keep::text, jsonb_build_object('merged', p_merge), jsonb_build_object('visits', v_moved), 'securite', p_reason);
end $$;

-- =============================================================================
-- RLS
-- =============================================================================
alter table public.visitors enable row level security;
alter table public.visitor_merges enable row level security;
alter table public.watchlist_levels enable row level security;
alter table public.watchlist_entries enable row level security;
alter table public.watchlist_history enable row level security;
alter table public.visits enable row level security;
alter table public.watchlist_checks enable row level security;
alter table public.security_incidents enable row level security;
alter table public.visit_items enable row level security;
alter table public.visit_item_history enable row level security;
alter table public.security_notes enable row level security;
revoke all on public.visitors, public.visitor_merges, public.watchlist_levels, public.watchlist_entries, public.watchlist_history, public.visits,
  public.watchlist_checks, public.security_incidents, public.visit_items, public.visit_item_history, public.security_notes from anon, authenticated;
grant select on public.visitors, public.visitor_merges, public.watchlist_levels, public.watchlist_entries, public.watchlist_history, public.visits,
  public.watchlist_checks, public.security_incidents, public.visit_items, public.visit_item_history, public.security_notes to authenticated;

create policy visitors_read on public.visitors for select to authenticated using (private.has_any_perm(array['security.visitors', 'security.watchlist']));
create policy merges_read on public.visitor_merges for select to authenticated using (private.has_any_perm(array['security.visitors', 'security.watchlist']));
create policy levels_read on public.watchlist_levels for select to authenticated using (private.has_any_perm(array['security.watchlist', 'security.watchlist_write']));
create policy watch_read on public.watchlist_entries for select to authenticated using (private.has_any_perm(array['security.watchlist', 'security.watchlist_write']));
create policy watch_hist_read on public.watchlist_history for select to authenticated using (private.has_any_perm(array['security.watchlist', 'security.watchlist_write']));
create policy checks_read on public.watchlist_checks for select to authenticated using (private.has_perm('security.watchlist'));
-- Le registre est visible de la Sécurité ; l'alerte (alert_entry_id) n'est exploitable qu'avec security.watchlist.
create policy visits_read on public.visits for select to authenticated using (private.has_perm('security.watchlist'));
create policy incidents_read on public.security_incidents for select to authenticated using (private.has_any_perm(array['security.visitors', 'security.items']));
create policy items_read on public.visit_items for select to authenticated using (private.has_any_perm(array['security.visitors', 'security.items']));
create policy item_hist_read on public.visit_item_history for select to authenticated using (private.has_any_perm(array['security.visitors', 'security.items']));
create policy notes_standard on public.security_notes for select to authenticated
  using (confidentiality = 'standard' and private.has_any_perm(array['security.notes', 'security.visitors']));
create policy notes_restricted on public.security_notes for select to authenticated
  using (confidentiality = 'restreint' and private.has_perm('security.watchlist'));

-- Registre exposé : la table visits n'est pas lisible directement ; la vue applique
-- le contrôle d'accès et ne révèle le statut de correspondance qu'avec security.watchlist.
create or replace view public.visits_registry as
  select v.id, v.ref, v.visitor_id, v.kind, v.status, v.last_name, v.first_name, v.birth_date, v.discord_id, v.organization, v.quality, v.reason,
    v.requested_agent_id, v.requested_service_id, v.appointment_id, v.expected_visitor_id, v.arrived_at, v.registered_by_name, v.notes,
    case when private.has_perm('security.watchlist') then v.match_status end as match_status,
    case when private.has_perm('security.watchlist') then v.alert_entry_id end as alert_entry_id,
    v.departed_at, v.departed_by_name, v.exit_observations, v.cancel_reason
  from public.visits v
  where private.has_any_perm(array['security.visitors', 'security.watchlist']);
grant select on public.visits_registry to authenticated;
revoke select on public.visits from authenticated;

grant execute on function public.security_lookup(text, text, date, text), public.security_register_arrival(jsonb), public.security_mark_absent(uuid, text),
  public.security_cancel_entry(uuid, text), public.security_resolve_match(bigint, text, text), public.security_deposit_item(uuid, jsonb),
  public.security_checkout(uuid, text, jsonb), public.security_incident_create(text, text, text, uuid), public.security_incident_close(uuid, text),
  public.watchlist_save(uuid, jsonb, text), public.watchlist_transition(uuid, text, text), public.security_note_add(text, uuid, text, text, text, uuid, text),
  public.visitor_merge(uuid, uuid, text) to authenticated;
revoke all on function public.watchlist_expire() from public, anon, authenticated;
grant execute on function public.watchlist_expire() to service_role;

alter publication supabase_realtime add table public.visit_items, public.security_incidents;
