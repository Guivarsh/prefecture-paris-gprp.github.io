-- =============================================================================
-- 0034 — Gestion : tâches et rappels, recrutement, formations et habilitations,
-- entretiens et évaluations, licences et autorisations, contrôles fiscaux,
-- classement des entreprises, sauvegarde / export, tableau de bord de la
-- direction. Tout se règle dans le site ; chaque action est tracée.
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('direction.read', 'Direction', 'Consulter le tableau de bord de la direction', true),
  ('tasks.manage', 'Tâches', 'Attribuer des tâches à tout agent ou service et voir toutes les tâches', false),
  ('rh.recruit', 'Ressources humaines', 'Gérer le recrutement (postes ouverts, candidatures, entretiens)', true),
  ('rh.trainings', 'Ressources humaines', 'Gérer les formations et habilitations des agents', false),
  ('rh.evaluations', 'Ressources humaines', 'Rédiger et partager les entretiens et évaluations', true),
  ('licences.manage', 'Licences et autorisations', 'Instruire les demandes de licences et autorisations, gérer les types', false),
  ('finance.controls', 'Finances publiques', 'Mener les contrôles fiscaux des entreprises', true),
  ('admin.backup', 'Administration', 'Exporter les données et télécharger une sauvegarde complète', true)
on conflict (code) do nothing;

-- Agent lié au compte connecté (par l'identifiant Discord).
create or replace function private.my_agent_id() returns uuid language sql stable security definer set search_path = '' as $$
  select a.id from public.agents a join public.profiles p on p.discord_id = a.discord_id where p.id = auth.uid() limit 1
$$;
create or replace function private.agent_service(p_agent uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select service_id from public.agents where id = p_agent
$$;

-- =============================================================================
-- 1. Tâches et rappels
-- =============================================================================
create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 160),
  description text check (description is null or length(description) <= 4000),
  assignee_profile uuid references public.profiles(id),
  assignee_service uuid references public.services(id),
  due_on date,
  priority text not null default 'normale' check (priority in ('normale', 'haute', 'urgente')),
  status text not null default 'a_faire' check (status in ('a_faire', 'en_cours', 'faite', 'annulee')),
  link text check (link is null or link ~ '^/[^\s]*$'),
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  done_at timestamptz,
  done_by_name text,
  check (assignee_profile is not null or assignee_service is not null)
);
create index tasks_assignee_idx on public.tasks(assignee_profile, status);

create or replace function private.can_see_task(t public.tasks) returns boolean language sql stable security definer set search_path = '' as $$
  select t.assignee_profile = auth.uid() or t.created_by = auth.uid() or private.has_perm('tasks.manage')
    or (t.assignee_service is not null and t.assignee_service = private.agent_service(private.my_agent_id()))
$$;

create or replace function public.task_save(p_id uuid, p_title text, p_description text, p_assignee_profile uuid, p_assignee_service uuid,
  p_due date, p_priority text, p_link text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; old public.tasks; v_self boolean;
begin
  if not private.is_approved() then raise exception 'Compte non validé' using errcode = '42501'; end if;
  if coalesce(trim(p_title), '') = '' then raise exception 'Intitulé obligatoire' using errcode = '22023'; end if;
  if p_assignee_profile is null and p_assignee_service is null then raise exception 'Choisissez une personne ou un service' using errcode = '22023'; end if;
  if coalesce(p_priority, 'normale') not in ('normale', 'haute', 'urgente') then raise exception 'Priorité invalide' using errcode = '22023'; end if;
  v_self := p_assignee_profile = auth.uid() and p_assignee_service is null;
  if not v_self and not private.has_perm('tasks.manage') then
    raise exception 'Seule une personne autorisée peut attribuer une tâche à quelqu’un d’autre' using errcode = '42501';
  end if;
  if v_id is null then
    insert into public.tasks(title, description, assignee_profile, assignee_service, due_on, priority, link, created_by, created_by_name)
    values (trim(p_title), nullif(trim(coalesce(p_description, '')), ''), p_assignee_profile, p_assignee_service, p_due, coalesce(p_priority, 'normale'),
      nullif(trim(coalesce(p_link, '')), ''), auth.uid(), private.actor_name())
    returning id into v_id;
    if p_assignee_profile is not null and p_assignee_profile <> auth.uid() then
      perform private.notify(p_assignee_profile, 'taches', 'Nouvelle tâche : ' || trim(p_title), null, '/taches', case p_priority when 'urgente' then 'urgent' when 'haute' then 'high' else 'normal' end);
    end if;
  else
    select * into old from public.tasks where id = v_id;
    if old.id is null then raise exception 'Tâche introuvable' using errcode = 'P0002'; end if;
    if old.created_by is distinct from auth.uid() and not private.has_perm('tasks.manage') then raise exception 'Permission refusée' using errcode = '42501'; end if;
    update public.tasks set title = trim(p_title), description = nullif(trim(coalesce(p_description, '')), ''), assignee_profile = p_assignee_profile,
      assignee_service = p_assignee_service, due_on = p_due, priority = coalesce(p_priority, 'normale'), link = nullif(trim(coalesce(p_link, '')), ''), updated_at = now()
    where id = v_id;
  end if;
  perform private.audit(case when p_id is null then 'task_create' else 'task_update' end, 'tasks', v_id::text, null, jsonb_build_object('title', p_title), 'taches');
  return v_id;
end $$;

-- Personnes à qui confier une tâche (comptes validés).
create or replace function public.task_people()
returns table (profile_id uuid, full_name text) language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_approved() then raise exception 'Compte non validé' using errcode = '42501'; end if;
  return query select p.id, coalesce(a.first_name || ' ' || upper(a.last_name), p.rp_name, p.discord_username, 'Compte')
  from public.profiles p left join public.agents a on a.discord_id = p.discord_id and a.departure_date is null
  where p.status = 'approved' order by 2;
end $$;

create or replace function public.task_set_status(p_id uuid, p_status text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tasks;
begin
  select * into t from public.tasks where id = p_id;
  if t.id is null or not private.can_see_task(t) then raise exception 'Tâche introuvable' using errcode = 'P0002'; end if;
  if p_status not in ('a_faire', 'en_cours', 'faite', 'annulee') then raise exception 'Statut invalide' using errcode = '22023'; end if;
  if p_status = 'annulee' and t.created_by is distinct from auth.uid() and not private.has_perm('tasks.manage') then raise exception 'Seul l’auteur peut annuler la tâche' using errcode = '42501'; end if;
  update public.tasks set status = p_status, updated_at = now(),
    done_at = case when p_status = 'faite' then now() end, done_by_name = case when p_status = 'faite' then private.actor_name() end
  where id = p_id;
  if p_status = 'faite' and t.created_by is not null and t.created_by <> auth.uid() then
    perform private.notify(t.created_by, 'taches', 'Tâche terminée : ' || t.title, private.actor_name(), '/taches');
  end if;
end $$;

-- =============================================================================
-- 2. Recrutement
-- =============================================================================
create table public.job_openings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  service_id uuid references public.services(id),
  description text check (description is null or length(description) <= 4000),
  open boolean not null default true,
  created_by_name text,
  created_at timestamptz not null default now()
);
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  opening_id uuid references public.job_openings(id),
  profile_id uuid not null references public.profiles(id),
  discord_id text,
  first_name text not null check (length(trim(first_name)) between 1 and 60),
  last_name text not null check (length(trim(last_name)) between 1 and 60),
  birth_date date,
  phone text,
  motivation text not null check (length(trim(motivation)) between 10 and 4000),
  experience text check (experience is null or length(experience) <= 4000),
  availability text check (availability is null or length(availability) <= 500),
  status text not null default 'nouvelle' check (status in ('nouvelle', 'en_examen', 'entretien', 'acceptee', 'refusee', 'retiree')),
  interview_at timestamptz,
  interview_note text,
  decision_note text,
  agent_id uuid references public.agents(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.application_notes (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications(id) on delete cascade,
  author_name text,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);

create or replace function public.job_opening_save(p_id uuid, p_title text, p_service uuid, p_description text, p_open boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('rh.recruit');
  if coalesce(trim(p_title), '') = '' then raise exception 'Intitulé du poste obligatoire' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.job_openings(title, service_id, description, open, created_by_name)
    values (trim(p_title), p_service, nullif(trim(coalesce(p_description, '')), ''), coalesce(p_open, true), private.actor_name()) returning id into v_id;
  else
    update public.job_openings set title = trim(p_title), service_id = p_service, description = nullif(trim(coalesce(p_description, '')), ''), open = coalesce(p_open, true) where id = v_id;
    if not found then raise exception 'Poste introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('job_opening_save', 'job_openings', v_id::text, null, jsonb_build_object('title', p_title, 'open', p_open), 'rh');
  return v_id;
end $$;

-- Candidature : tout compte connecté non bloqué (même en attente de validation).
create or replace function public.application_submit(p_opening uuid, p_first text, p_last text, p_birth date, p_phone text,
  p_motivation text, p_experience text, p_availability text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; p public.profiles;
begin
  select * into p from public.profiles where id = auth.uid();
  if p.id is null or p.status not in ('pending', 'approved') then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if p_opening is not null and not exists (select 1 from public.job_openings where id = p_opening and open) then raise exception 'Ce poste n’est plus ouvert' using errcode = '22023'; end if;
  if exists (select 1 from public.applications where profile_id = auth.uid() and status in ('nouvelle', 'en_examen', 'entretien')) then
    raise exception 'Vous avez déjà une candidature en cours' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_motivation, ''))) < 10 then raise exception 'Expliquez votre motivation (10 caractères au moins)' using errcode = '22023'; end if;
  insert into public.applications(ref, opening_id, profile_id, discord_id, first_name, last_name, birth_date, phone, motivation, experience, availability)
  values (private.new_ref('CAND'), p_opening, auth.uid(), p.discord_id, trim(p_first), trim(p_last), p_birth, nullif(trim(coalesce(p_phone, '')), ''),
    trim(p_motivation), nullif(trim(coalesce(p_experience, '')), ''), nullif(trim(coalesce(p_availability, '')), ''))
  returning id into v_id;
  perform private.notify_perm('rh.recruit', 'rh', 'Nouvelle candidature : ' || trim(p_first) || ' ' || upper(trim(p_last)), null, '/recrutement');
  perform private.audit('application_submit', 'applications', v_id::text, null, null, 'rh');
  return v_id;
end $$;

create or replace function public.application_withdraw(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.applications set status = 'retiree', updated_at = now() where id = p_id and profile_id = auth.uid() and status in ('nouvelle', 'en_examen', 'entretien');
  if not found then raise exception 'Candidature introuvable ou déjà traitée' using errcode = 'P0002'; end if;
end $$;

create or replace function public.application_set_status(p_id uuid, p_status text, p_note text, p_interview_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.applications;
begin
  perform private.require_perm('rh.recruit');
  select * into a from public.applications where id = p_id;
  if a.id is null then raise exception 'Candidature introuvable' using errcode = 'P0002'; end if;
  if p_status not in ('en_examen', 'entretien', 'refusee', 'nouvelle') then raise exception 'Statut invalide (l’embauche se fait avec « Recruter »)' using errcode = '22023'; end if;
  if p_status = 'entretien' and p_interview_at is null then raise exception 'Date de l’entretien obligatoire' using errcode = '22023'; end if;
  update public.applications set status = p_status, updated_at = now(),
    interview_at = case when p_status = 'entretien' then p_interview_at else interview_at end,
    interview_note = case when p_status = 'entretien' then nullif(trim(coalesce(p_note, '')), '') else interview_note end,
    decision_note = case when p_status = 'refusee' then nullif(trim(coalesce(p_note, '')), '') else decision_note end
  where id = p_id;
  perform private.notify(a.profile_id, 'compte',
    case p_status when 'entretien' then 'Entretien de recrutement le ' || to_char(p_interview_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
      when 'refusee' then 'Votre candidature n’a pas été retenue' else 'Votre candidature est en cours d’examen' end,
    case when p_status = 'entretien' then nullif(trim(coalesce(p_note, '')), '') when p_status = 'refusee' then nullif(trim(coalesce(p_note, '')), '') end, '/candidature', 'high');
  perform private.audit('application_set_status', 'applications', p_id::text, jsonb_build_object('status', a.status), jsonb_build_object('status', p_status), 'rh', p_note);
end $$;

create or replace function public.application_note_add(p_id uuid, p_body text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('rh.recruit');
  if not exists (select 1 from public.applications where id = p_id) then raise exception 'Candidature introuvable' using errcode = 'P0002'; end if;
  insert into public.application_notes(application_id, author_name, body) values (p_id, private.actor_name(), trim(p_body));
end $$;

-- Recruter : crée la fiche agent (rh.write) et clôt la candidature.
create or replace function public.application_hire(p_id uuid, p_service uuid, p_grade uuid, p_position text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare a public.applications; v_agent uuid;
begin
  perform private.require_perm('rh.recruit');
  perform private.require_perm('rh.write');
  select * into a from public.applications where id = p_id for update;
  if a.id is null or a.status in ('acceptee', 'retiree') then raise exception 'Candidature introuvable ou déjà traitée' using errcode = 'P0002'; end if;
  select id into v_agent from public.agents where discord_id = a.discord_id;
  if v_agent is null then
    v_agent := public.rh_agent_save(null, jsonb_strip_nulls(jsonb_build_object('discord_id', a.discord_id, 'last_name', a.last_name, 'first_name', a.first_name,
      'birth_date', a.birth_date, 'phone', a.phone, 'service_id', p_service, 'grade_id', p_grade, 'position', nullif(trim(coalesce(p_position, '')), ''),
      'arrival_date', (now() at time zone 'Europe/Paris')::date)), false, 'Recrutement ' || a.ref);
  end if;
  update public.applications set status = 'acceptee', agent_id = v_agent, updated_at = now() where id = p_id;
  perform private.notify(a.profile_id, 'compte', 'Votre candidature est acceptée : bienvenue !', 'Votre fiche agent est créée.', '/mon-espace', 'high');
  perform private.audit('application_hire', 'applications', p_id::text, null, jsonb_build_object('agent', v_agent), 'rh');
  return v_agent;
end $$;

-- =============================================================================
-- 3. Formations et habilitations
-- =============================================================================
create table public.trainings (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  kind text not null default 'formation' check (kind in ('formation', 'habilitation')),
  description text,
  validity_months int check (validity_months is null or validity_months between 1 and 120),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.agent_trainings (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  training_id uuid not null references public.trainings(id),
  obtained_on date not null,
  expires_on date,
  trainer_name text,
  note text,
  revoked_at timestamptz,
  revoked_reason text,
  created_by_name text,
  created_at timestamptz not null default now()
);
create index agent_trainings_agent_idx on public.agent_trainings(agent_id);

create or replace function public.training_save(p_id uuid, p_name text, p_kind text, p_description text, p_validity int, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('rh.trainings');
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if p_kind not in ('formation', 'habilitation') then raise exception 'Type invalide' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.trainings(name, kind, description, validity_months, active) values (trim(p_name), p_kind, nullif(trim(coalesce(p_description, '')), ''), p_validity, coalesce(p_active, true)) returning id into v_id;
  else
    update public.trainings set name = trim(p_name), kind = p_kind, description = nullif(trim(coalesce(p_description, '')), ''), validity_months = p_validity, active = coalesce(p_active, true) where id = v_id;
    if not found then raise exception 'Formation introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('training_save', 'trainings', v_id::text, null, jsonb_build_object('name', p_name), 'rh');
  return v_id;
end $$;

create or replace function public.agent_training_add(p_agent uuid, p_training uuid, p_obtained date, p_trainer text, p_note text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.trainings; v_id uuid;
begin
  perform private.require_perm('rh.trainings');
  select * into t from public.trainings where id = p_training and active;
  if t.id is null then raise exception 'Formation introuvable ou inactive' using errcode = 'P0002'; end if;
  if not exists (select 1 from public.agents where id = p_agent) then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  if p_obtained is null or p_obtained > (now() at time zone 'Europe/Paris')::date then raise exception 'Date d’obtention invalide' using errcode = '22023'; end if;
  insert into public.agent_trainings(agent_id, training_id, obtained_on, expires_on, trainer_name, note, created_by_name)
  values (p_agent, p_training, p_obtained, case when t.validity_months is not null then (p_obtained + make_interval(months => t.validity_months))::date end,
    nullif(trim(coalesce(p_trainer, '')), ''), nullif(trim(coalesce(p_note, '')), ''), private.actor_name())
  returning id into v_id;
  perform private.notify_agent(p_agent, 'rh', (case t.kind when 'habilitation' then 'Habilitation obtenue : ' else 'Formation validée : ' end) || t.name, '/mon-espace');
  perform private.audit('agent_training_add', 'agent_trainings', v_id::text, null, jsonb_build_object('agent', p_agent, 'training', t.name), 'rh');
  return v_id;
end $$;

create or replace function public.agent_training_revoke(p_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('rh.trainings');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.agent_trainings set revoked_at = now(), revoked_reason = trim(p_reason) where id = p_id and revoked_at is null;
  if not found then raise exception 'Introuvable ou déjà retirée' using errcode = 'P0002'; end if;
  perform private.audit('agent_training_revoke', 'agent_trainings', p_id::text, null, null, 'rh', p_reason);
end $$;

-- =============================================================================
-- 4. Entretiens et évaluations
-- =============================================================================
create table public.evaluations (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents(id),
  kind text not null default 'annuelle' check (kind in ('annuelle', 'fin_essai', 'autre')),
  title text not null check (length(trim(title)) between 1 and 160),
  held_on date not null,
  evaluator_id uuid references public.profiles(id),
  evaluator_name text,
  scores jsonb not null default '{}'::jsonb,
  strengths text, improvements text,
  objectives jsonb not null default '[]'::jsonb,
  opinion text,
  status text not null default 'brouillon' check (status in ('brouillon', 'partagee', 'signee')),
  agent_comment text,
  acknowledged_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index evaluations_agent_idx on public.evaluations(agent_id);

create or replace function public.evaluation_save(p_id uuid, p_agent uuid, p_kind text, p_title text, p_held_on date, p_scores jsonb,
  p_strengths text, p_improvements text, p_objectives jsonb, p_opinion text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id; k text; v jsonb;
begin
  perform private.require_perm('rh.evaluations');
  if not exists (select 1 from public.agents where id = p_agent) then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  if p_kind not in ('annuelle', 'fin_essai', 'autre') or coalesce(trim(p_title), '') = '' or p_held_on is null then raise exception 'Type, intitulé et date obligatoires' using errcode = '22023'; end if;
  if jsonb_typeof(coalesce(p_scores, '{}')) <> 'object' then raise exception 'Notes invalides' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(coalesce(p_scores, '{}')) loop
    if jsonb_typeof(v) <> 'number' or (v #>> '{}')::numeric not in (1, 2, 3, 4, 5) then raise exception 'Note de 1 à 5 attendue pour « % »', k using errcode = '22023'; end if;
  end loop;
  if jsonb_typeof(coalesce(p_objectives, '[]')) <> 'array' then raise exception 'Objectifs invalides' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.evaluations(agent_id, kind, title, held_on, evaluator_id, evaluator_name, scores, strengths, improvements, objectives, opinion)
    values (p_agent, p_kind, trim(p_title), p_held_on, auth.uid(), private.actor_name(), coalesce(p_scores, '{}'), nullif(trim(coalesce(p_strengths, '')), ''),
      nullif(trim(coalesce(p_improvements, '')), ''), coalesce(p_objectives, '[]'), nullif(trim(coalesce(p_opinion, '')), ''))
    returning id into v_id;
  else
    update public.evaluations set kind = p_kind, title = trim(p_title), held_on = p_held_on, scores = coalesce(p_scores, '{}'),
      strengths = nullif(trim(coalesce(p_strengths, '')), ''), improvements = nullif(trim(coalesce(p_improvements, '')), ''), objectives = coalesce(p_objectives, '[]'),
      opinion = nullif(trim(coalesce(p_opinion, '')), ''), updated_at = now()
    where id = v_id and status = 'brouillon';
    if not found then raise exception 'Seul un brouillon se modifie' using errcode = '22023'; end if;
  end if;
  perform private.audit('evaluation_save', 'evaluations', v_id::text, null, jsonb_build_object('agent', p_agent, 'title', p_title), 'rh');
  return v_id;
end $$;

create or replace function public.evaluation_share(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.evaluations;
begin
  perform private.require_perm('rh.evaluations');
  update public.evaluations set status = 'partagee', updated_at = now() where id = p_id and status = 'brouillon' returning * into e;
  if e.id is null then raise exception 'Brouillon introuvable' using errcode = 'P0002'; end if;
  perform private.notify_agent(e.agent_id, 'rh', 'Compte rendu d’entretien à lire : ' || e.title, '/mon-espace');
  perform private.audit('evaluation_share', 'evaluations', p_id::text, null, null, 'rh');
end $$;

create or replace function public.evaluation_acknowledge(p_id uuid, p_comment text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.evaluations set status = 'signee', agent_comment = nullif(trim(coalesce(p_comment, '')), ''), acknowledged_at = now(), updated_at = now()
  where id = p_id and status = 'partagee' and agent_id = private.my_agent_id();
  if not found then raise exception 'Entretien introuvable ou déjà signé' using errcode = 'P0002'; end if;
  perform private.audit('evaluation_acknowledge', 'evaluations', p_id::text, null, null, 'rh');
end $$;

create or replace function public.evaluation_settings_save(p_criteria text[])
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('rh.evaluations');
  if coalesce(array_length(p_criteria, 1), 0) = 0 or array_length(p_criteria, 1) > 15 then raise exception 'Entre 1 et 15 critères' using errcode = '22023'; end if;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'evaluation', coalesce(max(version), 0) + 1, jsonb_build_object('criteres', to_jsonb(array(select trim(x) from unnest(p_criteria) x where trim(x) <> ''))), 'Critères d’évaluation', auth.uid()
  from public.settings_versions where key = 'evaluation';
end $$;

create or replace function public.evaluation_settings() returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(private.setting('evaluation'), '{"criteres":["Ponctualité","Tenue et présentation","Respect des consignes","Travail en équipe","Relation avec le public"]}'::jsonb)
$$;

-- =============================================================================
-- 5. Licences et autorisations
-- =============================================================================
insert into storage.buckets(id, name, public, file_size_limit) values ('licences', 'licences', false, 10485760)
on conflict (id) do update set public = false;

create table public.licence_types (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 120),
  description text,
  documents text,
  validity_months int check (validity_months is null or validity_months between 1 and 120),
  fee bigint check (fee is null or fee >= 0),
  for_companies boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.licence_requests (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  type_id uuid not null references public.licence_types(id),
  company_id uuid references public.companies(id),
  requester_profile uuid references public.profiles(id),
  requester_name text,
  details text not null check (length(trim(details)) between 1 and 6000),
  status text not null default 'deposee' check (status in ('deposee', 'instruction', 'complement', 'accordee', 'refusee', 'retiree')),
  decision_note text,
  number text unique,
  valid_from date, valid_until date,
  decided_by_name text, decided_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.licence_messages (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.licence_requests(id) on delete cascade,
  author_name text,
  from_admin boolean not null default false,
  body text not null check (length(trim(body)) between 1 and 4000),
  created_at timestamptz not null default now()
);
create table public.licence_files (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.licence_requests(id) on delete cascade,
  path text not null unique,
  name text not null,
  mime text, size bigint,
  uploaded_by_name text,
  created_at timestamptz not null default now()
);

create or replace function private.can_read_licence(p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.licence_requests r where r.id = p_id and (
    private.has_perm('licences.manage') or r.requester_profile = auth.uid() or (r.company_id is not null and private.has_company_access(r.company_id))))
$$;

create or replace function public.licence_type_save(p_id uuid, p_name text, p_description text, p_documents text, p_validity int, p_fee bigint, p_for_companies boolean, p_active boolean)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('licences.manage');
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.licence_types(name, description, documents, validity_months, fee, for_companies, active)
    values (trim(p_name), nullif(trim(coalesce(p_description, '')), ''), nullif(trim(coalesce(p_documents, '')), ''), p_validity, p_fee, coalesce(p_for_companies, true), coalesce(p_active, true))
    returning id into v_id;
  else
    update public.licence_types set name = trim(p_name), description = nullif(trim(coalesce(p_description, '')), ''), documents = nullif(trim(coalesce(p_documents, '')), ''),
      validity_months = p_validity, fee = p_fee, for_companies = coalesce(p_for_companies, true), active = coalesce(p_active, true) where id = v_id;
    if not found then raise exception 'Type introuvable' using errcode = 'P0002'; end if;
  end if;
  perform private.audit('licence_type_save', 'licence_types', v_id::text, null, jsonb_build_object('name', p_name), 'licences');
  return v_id;
end $$;

create or replace function private.licence_attach(p_request uuid, p_files jsonb) returns void language plpgsql security definer set search_path = '' as $$
declare f jsonb;
begin
  if p_files is null then return; end if;
  if jsonb_typeof(p_files) <> 'array' or jsonb_array_length(p_files) > 10 then raise exception '10 fichiers au plus' using errcode = '22023'; end if;
  for f in select * from jsonb_array_elements(p_files) loop
    if coalesce(f ->> 'path', '') !~ '^[0-9a-f-]{36}/[^/]{1,160}$' or not exists (select 1 from storage.objects where bucket_id = 'licences' and name = f ->> 'path') then
      raise exception 'Fichier introuvable : %', coalesce(f ->> 'name', '?') using errcode = '22023';
    end if;
    insert into public.licence_files(request_id, path, name, mime, size, uploaded_by_name)
    values (p_request, f ->> 'path', left(coalesce(f ->> 'name', 'fichier'), 160), f ->> 'mime', (f ->> 'size')::bigint, private.actor_name())
    on conflict (path) do nothing;
  end loop;
end $$;

create or replace function public.licence_request_submit(p_type uuid, p_company uuid, p_details text, p_files jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare t public.licence_types; v_id uuid;
begin
  select * into t from public.licence_types where id = p_type and active;
  if t.id is null then raise exception 'Type de demande introuvable' using errcode = 'P0002'; end if;
  if t.for_companies then
    if p_company is null or not private.has_company_access(p_company) then raise exception 'Choisissez une de vos entreprises' using errcode = '42501'; end if;
  elsif not private.is_approved() and not private.is_company_user() then raise exception 'Connexion requise' using errcode = '42501';
  end if;
  if coalesce(trim(p_details), '') = '' then raise exception 'Décrivez votre demande' using errcode = '22023'; end if;
  insert into public.licence_requests(ref, type_id, company_id, requester_profile, requester_name, details)
  values (private.new_ref('LIC'), p_type, case when t.for_companies then p_company end, auth.uid(), private.actor_name(), trim(p_details))
  returning id into v_id;
  perform private.licence_attach(v_id, p_files);
  perform private.notify_perm('licences.manage', 'licences', 'Nouvelle demande : ' || t.name, null, '/autorisations/' || v_id);
  perform private.audit('licence_request_submit', 'licence_requests', v_id::text, null, jsonb_build_object('type', t.name), 'licences');
  return v_id;
end $$;

create or replace function public.licence_message_add(p_id uuid, p_body text, p_files jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.licence_requests; v_admin boolean := private.has_perm('licences.manage');
begin
  select * into r from public.licence_requests where id = p_id;
  if r.id is null or not private.can_read_licence(p_id) then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if r.status in ('refusee', 'retiree') then raise exception 'Demande close' using errcode = '22023'; end if;
  insert into public.licence_messages(request_id, author_name, from_admin, body) values (p_id, private.actor_name(), v_admin, trim(p_body));
  perform private.licence_attach(p_id, p_files);
  if v_admin then
    if r.requester_profile is not null then perform private.notify(r.requester_profile, 'licences', 'Message sur votre demande ' || r.ref, null, '/autorisations/' || p_id); end if;
  else
    update public.licence_requests set status = case when status = 'complement' then 'instruction' else status end, updated_at = now() where id = p_id;
    perform private.notify_perm('licences.manage', 'licences', 'Réponse sur la demande ' || r.ref, null, '/autorisations/' || p_id);
  end if;
end $$;

create or replace function public.licence_decide(p_id uuid, p_status text, p_note text, p_valid_from date)
returns void language plpgsql security definer set search_path = '' as $$
declare r public.licence_requests; t public.licence_types; v_num text; v_from date;
begin
  perform private.require_perm('licences.manage');
  select * into r from public.licence_requests where id = p_id for update;
  if r.id is null then raise exception 'Demande introuvable' using errcode = 'P0002'; end if;
  if p_status not in ('instruction', 'complement', 'accordee', 'refusee', 'retiree') then raise exception 'Décision invalide' using errcode = '22023'; end if;
  if p_status in ('complement', 'refusee', 'retiree') and coalesce(trim(p_note), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if p_status = 'retiree' and r.status <> 'accordee' then raise exception 'Seule une autorisation accordée peut être retirée' using errcode = '22023'; end if;
  if p_status <> 'retiree' and r.status in ('accordee', 'refusee', 'retiree') then raise exception 'Demande déjà décidée' using errcode = '22023'; end if;
  select * into t from public.licence_types where id = r.type_id;
  if p_status = 'accordee' then
    v_from := coalesce(p_valid_from, (now() at time zone 'Europe/Paris')::date);
    v_num := 'AUT-' || to_char(v_from, 'YYYY') || '-' || lpad((select count(*) + 1 from public.licence_requests where number is not null)::text, 4, '0');
  end if;
  update public.licence_requests set status = p_status, decision_note = coalesce(nullif(trim(coalesce(p_note, '')), ''), decision_note), updated_at = now(),
    number = coalesce(v_num, number), valid_from = coalesce(v_from, valid_from),
    valid_until = case when p_status = 'accordee' and t.validity_months is not null then (v_from + make_interval(months => t.validity_months))::date else valid_until end,
    decided_by_name = case when p_status in ('accordee', 'refusee', 'retiree') then private.actor_name() else decided_by_name end,
    decided_at = case when p_status in ('accordee', 'refusee', 'retiree') then now() else decided_at end
  where id = p_id;
  if nullif(trim(coalesce(p_note, '')), '') is not null then
    insert into public.licence_messages(request_id, author_name, from_admin, body) values (p_id, private.actor_name(), true, trim(p_note));
  end if;
  if r.requester_profile is not null then
    perform private.notify(r.requester_profile, 'licences', t.name || ' : ' || case p_status when 'accordee' then 'autorisation accordée' when 'refusee' then 'demande refusée'
      when 'complement' then 'complément demandé' when 'retiree' then 'autorisation retirée' else 'demande en instruction' end, null, '/autorisations/' || p_id,
      case when p_status in ('accordee', 'refusee', 'retiree', 'complement') then 'high' else 'normal' end);
  end if;
  perform private.audit('licence_decide', 'licence_requests', p_id::text, jsonb_build_object('status', r.status), jsonb_build_object('status', p_status, 'number', v_num), 'licences', p_note);
end $$;

create or replace function public.licence_withdraw(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  update public.licence_requests set status = 'retiree', decision_note = 'Retirée par le demandeur', updated_at = now()
  where id = p_id and requester_profile = auth.uid() and status in ('deposee', 'instruction', 'complement');
  if not found then raise exception 'Demande introuvable ou déjà décidée' using errcode = 'P0002'; end if;
end $$;

-- =============================================================================
-- 6. Contrôles fiscaux
-- =============================================================================
alter table public.company_penalties drop constraint if exists company_penalties_kind_check;
alter table public.company_penalties add constraint company_penalties_kind_check check (kind in ('retard', 'convocation', 'majoration', 'amende', 'autre', 'redressement'));

create table public.tax_controls (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  company_id uuid not null references public.companies(id),
  origin text not null check (origin in ('ciblage', 'tirage')),
  reason text,
  periods text,
  status text not null default 'ouvert' check (status in ('ouvert', 'convoque', 'en_cours', 'clos')),
  convocation_at timestamptz,
  convocation_place text,
  findings text,
  conclusion text check (conclusion is null or conclusion in ('conforme', 'redressement', 'sanction')),
  adjustment bigint check (adjustment is null or adjustment >= 0),
  penalty_id uuid references public.company_penalties(id),
  controller_name text,
  opened_at timestamptz not null default now(),
  closed_at timestamptz
);
create index tax_controls_company_idx on public.tax_controls(company_id);

create or replace function public.tax_control_open(p_company uuid, p_origin text, p_reason text, p_periods text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('finance.controls');
  if not exists (select 1 from public.companies where id = p_company) then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if exists (select 1 from public.tax_controls where company_id = p_company and status <> 'clos') then raise exception 'Un contrôle est déjà en cours pour cette entreprise' using errcode = '22023'; end if;
  insert into public.tax_controls(ref, company_id, origin, reason, periods, controller_name)
  values (private.new_ref('CTRL'), p_company, coalesce(p_origin, 'ciblage'), nullif(trim(coalesce(p_reason, '')), ''), nullif(trim(coalesce(p_periods, '')), ''), private.actor_name())
  returning id into v_id;
  perform private.audit('tax_control_open', 'tax_controls', v_id::text, null, jsonb_build_object('company', p_company, 'origin', p_origin), 'fiscalite', p_reason);
  return v_id;
end $$;

-- Tirage au sort parmi les entreprises actives non contrôlées depuis p_weeks semaines.
create or replace function public.tax_control_draw(p_count int, p_weeks int default 8)
returns int language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0;
begin
  perform private.require_perm('finance.controls');
  if p_count not between 1 and 20 then raise exception 'Entre 1 et 20 entreprises' using errcode = '22023'; end if;
  for c in select co.id from public.companies co
           where co.active and not exists (select 1 from public.tax_controls t where t.company_id = co.id and (t.status <> 'clos' or t.opened_at > now() - make_interval(weeks => coalesce(p_weeks, 8))))
           order by random() limit p_count loop
    perform public.tax_control_open(c.id, 'tirage', 'Tirage au sort', null);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.tax_control_convoke(p_id uuid, p_at timestamptz, p_place text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls;
begin
  perform private.require_perm('finance.controls');
  if p_at is null then raise exception 'Date de convocation obligatoire' using errcode = '22023'; end if;
  update public.tax_controls set status = 'convoque', convocation_at = p_at, convocation_place = nullif(trim(coalesce(p_place, '')), '') where id = p_id and status <> 'clos' returning * into t;
  if t.id is null then raise exception 'Contrôle introuvable ou clos' using errcode = 'P0002'; end if;
  perform private.notify_company(t.company_id, 'fiscalite', 'Contrôle fiscal ' || t.ref || ' : convocation le ' || to_char(p_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
    || coalesce(' — ' || nullif(trim(coalesce(p_place, '')), ''), ''), '/entreprise/' || t.company_id, 'high', 'ctrl-conv-' || t.id || '-' || extract(epoch from p_at)::bigint);
  perform private.audit('tax_control_convoke', 'tax_controls', p_id::text, null, jsonb_build_object('at', p_at), 'fiscalite', p_note);
end $$;

create or replace function public.tax_control_update(p_id uuid, p_status text, p_findings text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('finance.controls');
  if p_status not in ('ouvert', 'convoque', 'en_cours') then raise exception 'Statut invalide (la clôture se fait avec « Clore »)' using errcode = '22023'; end if;
  update public.tax_controls set status = p_status, findings = nullif(trim(coalesce(p_findings, '')), '') where id = p_id and status <> 'clos';
  if not found then raise exception 'Contrôle introuvable ou clos' using errcode = 'P0002'; end if;
end $$;

create or replace function public.tax_control_close(p_id uuid, p_conclusion text, p_findings text, p_adjustment bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; v_pen uuid;
begin
  perform private.require_perm('finance.controls');
  select * into t from public.tax_controls where id = p_id for update;
  if t.id is null or t.status = 'clos' then raise exception 'Contrôle introuvable ou déjà clos' using errcode = 'P0002'; end if;
  if p_conclusion not in ('conforme', 'redressement', 'sanction') then raise exception 'Conclusion invalide' using errcode = '22023'; end if;
  if coalesce(trim(p_findings), '') = '' then raise exception 'Rapport de contrôle obligatoire' using errcode = '22023'; end if;
  if p_conclusion = 'redressement' and coalesce(p_adjustment, 0) <= 0 then raise exception 'Montant du redressement obligatoire' using errcode = '22023'; end if;
  if coalesce(p_adjustment, 0) > 0 then
    insert into public.company_penalties(company_id, kind, amount, reason, created_by)
    values (t.company_id, 'redressement', p_adjustment, 'Redressement — contrôle fiscal ' || t.ref, auth.uid()) returning id into v_pen;
  end if;
  update public.tax_controls set status = 'clos', conclusion = p_conclusion, findings = trim(p_findings), adjustment = nullif(coalesce(p_adjustment, 0), 0),
    penalty_id = v_pen, closed_at = now() where id = p_id;
  perform private.notify_company(t.company_id, 'fiscalite', 'Contrôle fiscal ' || t.ref || ' clos : ' || case p_conclusion when 'conforme' then 'situation conforme'
    when 'redressement' then 'redressement de ' || private.euro(p_adjustment) else 'sanction' end, '/entreprise/' || t.company_id, 'high', 'ctrl-close-' || t.id);
  perform private.audit('tax_control_close', 'tax_controls', p_id::text, null, jsonb_build_object('conclusion', p_conclusion, 'adjustment', p_adjustment), 'fiscalite');
end $$;

-- Ce que voit l'entreprise de ses contrôles.
create or replace function public.company_controls(p_company uuid)
returns table (id uuid, ref text, status text, convocation_at timestamptz, convocation_place text, conclusion text, adjustment bigint, findings text, opened_at timestamptz, closed_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_company_access(p_company) or private.has_any_perm(array['finance.read', 'finance.controls'])) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return query select t.id, t.ref, t.status, t.convocation_at, t.convocation_place, t.conclusion, t.adjustment,
    case when t.status = 'clos' then t.findings end, t.opened_at, t.closed_at
  from public.tax_controls t where t.company_id = p_company order by t.opened_at desc;
end $$;

-- =============================================================================
-- 7. Classement des entreprises
-- =============================================================================
create or replace function public.ranking_settings() returns jsonb language sql stable security definer set search_path = '' as $$
  select '{"actif": false, "montants": false, "nombre": 10}'::jsonb || coalesce(private.setting('classement'), '{}'::jsonb)
$$;
create or replace function public.ranking_settings_save(p_actif boolean, p_montants boolean, p_nombre int)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('finance.rules');
  if p_nombre not between 3 and 50 then raise exception 'Entre 3 et 50 entreprises' using errcode = '22023'; end if;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'classement', coalesce(max(version), 0) + 1, jsonb_build_object('actif', p_actif, 'montants', p_montants, 'nombre', p_nombre), 'Classement des entreprises', auth.uid()
  from public.settings_versions where key = 'classement';
end $$;

create or replace function public.companies_ranking(p_period text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare s jsonb := public.ranking_settings(); v_staff boolean := private.has_any_perm(array['finance.read', 'finance.rules']); v_amounts boolean;
begin
  if not v_staff then
    if not (s ->> 'actif')::boolean then raise exception 'Le classement n’est pas publié' using errcode = '42501'; end if;
    if not (private.is_approved() or private.is_company_user()) then raise exception 'Connexion requise' using errcode = '42501'; end if;
  end if;
  perform private.period_monday(p_period);
  v_amounts := v_staff or (s ->> 'montants')::boolean;
  return jsonb_build_object('period', p_period, 'montants', v_amounts, 'actif', (s ->> 'actif')::boolean,
    'top', coalesce((select jsonb_agg(x order by x.rang) from (
        select row_number() over (order by d.ca desc) as rang, c.name, coalesce(c.activity, 'Autre') as activite, case when v_amounts then d.ca end as ca
        from public.tax_declarations d join public.companies c on c.id = d.company_id
        where d.period = p_period and d.status = 'validated' and not d.no_activity order by d.ca desc limit (s ->> 'nombre')::int) x), '[]'::jsonb),
    'secteurs', coalesce((select jsonb_agg(to_jsonb(y) - case when v_amounts then '' else 'total' end order by y.total desc) from (
        select coalesce(c.activity, 'Autre') as activite, count(*) as entreprises, case when v_amounts then sum(d.ca) end as ca, sum(d.ca) as total
        from public.tax_declarations d join public.companies c on c.id = d.company_id
        where d.period = p_period and d.status = 'validated' group by coalesce(c.activity, 'Autre')) y), '[]'::jsonb));
end $$;

-- =============================================================================
-- 8. Sauvegarde et export
-- =============================================================================
create or replace function public.admin_export(p_dataset text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.require_perm('admin.backup');
  if p_dataset not in ('agents', 'entreprises', 'declarations', 'impositions', 'paiements', 'penalites', 'paie', 'budget', 'demandes', 'visiteurs', 'candidatures', 'formations', 'licences', 'controles', 'audit') then
    raise exception 'Jeu de données inconnu' using errcode = '22023';
  end if;
  execute case p_dataset
    when 'agents' then $q$select jsonb_agg(x order by x."Nom") from (select a.matricule as "Matricule", a.last_name as "Nom", a.first_name as "Prénom", a.discord_id as "Discord",
      g.name as "Grade", s.name as "Service", a.position as "Poste", a.email as "E-mail", a.phone as "Téléphone", a.arrival_date as "Arrivée", a.start_date as "Prise de fonctions",
      a.departure_date as "Départ" from public.agents a left join public.grades g on g.id = a.grade_id left join public.services s on s.id = a.service_id where a.removed_at is null) x$q$
    when 'entreprises' then $q$select jsonb_agg(x order by x."Nom") from (select c.code as "Code", c.name as "Nom", c.activity as "Activité", c.active as "Active",
      l.rp_name as "Dirigeant", l.discord_id as "Discord dirigeant", c.created_at as "Créée le" from public.companies c
      left join public.company_leaders l on l.company_id = c.id and l.ended_at is null) x$q$
    when 'declarations' then $q$select jsonb_agg(x order by x."Semaine" desc) from (select d.ref as "Référence", c.name as "Entreprise", d.period as "Semaine", d.status as "Statut",
      d.ca as "Chiffre d'affaires", d.charges as "Charges", d.masse as "Masse salariale", d.total as "Total dû", d.late as "En retard", d.declarant_name as "Déclarant",
      d.submitted_at as "Déposée le" from public.tax_declarations d join public.companies c on c.id = d.company_id) x$q$
    when 'impositions' then $q$select jsonb_agg(x order by x."Émis le" desc) from (select a.ref as "Référence", c.name as "Entreprise", a.status as "Statut", a.amount as "Montant",
      a.issued_at as "Émis le", a.due_at as "Échéance", a.paid_at as "Payé le" from public.tax_assessments a join public.companies c on c.id = a.company_id) x$q$
    when 'paiements' then $q$select jsonb_agg(x order by x."Date" desc) from (select c.name as "Entreprise", p.amount as "Montant", p.method as "Moyen", p.paid_at as "Date",
      p.recorded_by_name as "Enregistré par", p.note as "Note" from public.company_payments p join public.companies c on c.id = p.company_id) x$q$
    when 'penalites' then $q$select jsonb_agg(x order by x."Créée le" desc) from (select c.name as "Entreprise", p.kind as "Nature", p.amount as "Montant", p.status as "Statut",
      p.reason as "Motif", p.created_at as "Créée le" from public.company_penalties p join public.companies c on c.id = p.company_id) x$q$
    when 'paie' then $q$select jsonb_agg(x order by x."Semaine" desc) from (select p.ref as "Référence", a.last_name || ' ' || a.first_name as "Agent", p.period as "Semaine",
      p.status as "Statut", p.amount as "Montant", p.validated_at as "Validé le", p.paid_at as "Payé le" from public.payslips p join public.agents a on a.id = p.agent_id) x$q$
    when 'budget' then $q$select jsonb_agg(x order by x."Date" desc) from (select b.name as "Compte", e.name as "Enveloppe", m.amount as "Montant", m.kind as "Nature",
      m.label as "Libellé", m.effective_on as "Date", m.created_by_name as "Par" from public.budget_movements m join public.budget_accounts b on b.id = m.account_id
      left join public.budget_envelopes e on e.id = m.envelope_id) x$q$
    when 'demandes' then $q$select jsonb_agg(x order by x."Date" desc) from (select r.ref as "Référence", b.name as "Service", r.object as "Objet", r.urgency as "Priorité",
      r.amount as "Demandé", r.amount_granted as "Accordé", r.status as "Statut", r.created_at as "Date" from public.budget_requests r join public.budget_accounts b on b.id = r.account_id) x$q$
    when 'visiteurs' then $q$select jsonb_agg(x order by x."Arrivée" desc) from (select v.ref as "Référence", v.last_name as "Nom", v.reason as "Motif", v.status as "Statut",
      v.arrived_at as "Arrivée", v.departed_at as "Départ" from public.visits v) x$q$
    when 'candidatures' then $q$select jsonb_agg(x order by x."Date" desc) from (select a.ref as "Référence", a.last_name as "Nom", a.first_name as "Prénom", o.title as "Poste",
      a.status as "Statut", a.interview_at as "Entretien", a.created_at as "Date" from public.applications a left join public.job_openings o on o.id = a.opening_id) x$q$
    when 'formations' then $q$select jsonb_agg(x order by x."Agent") from (select a.last_name || ' ' || a.first_name as "Agent", t.name as "Formation", t.kind as "Type",
      at.obtained_on as "Obtenue le", at.expires_on as "Expire le", at.revoked_at as "Retirée le" from public.agent_trainings at join public.agents a on a.id = at.agent_id
      join public.trainings t on t.id = at.training_id) x$q$
    when 'licences' then $q$select jsonb_agg(x order by x."Déposée le" desc) from (select r.ref as "Référence", t.name as "Type", c.name as "Entreprise", r.requester_name as "Demandeur",
      r.status as "Statut", r.number as "Numéro", r.valid_until as "Valable jusqu'au", r.created_at as "Déposée le" from public.licence_requests r
      join public.licence_types t on t.id = r.type_id left join public.companies c on c.id = r.company_id) x$q$
    when 'controles' then $q$select jsonb_agg(x order by x."Ouvert le" desc) from (select t.ref as "Référence", c.name as "Entreprise", t.origin as "Origine", t.status as "Statut",
      t.conclusion as "Conclusion", t.adjustment as "Redressement", t.opened_at as "Ouvert le", t.closed_at as "Clos le" from public.tax_controls t join public.companies c on c.id = t.company_id) x$q$
    when 'audit' then $q$select jsonb_agg(x order by x."Date" desc) from (select l.at as "Date", l.actor_discord_id as "Auteur (Discord)", l.module as "Module", l.action as "Action",
      l.entity as "Élément", l.entity_id as "Identifiant", l.reason as "Motif" from public.audit_log l order by l.at desc limit 20000) x$q$
    else null end into r;
  perform private.audit('admin_export', 'export', p_dataset, null, null, 'admin');
  return coalesce(r, '[]'::jsonb);
end $$;

-- Sauvegarde complète (lecture seule) : toutes les tables métier en JSON.
create or replace function public.admin_full_backup()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare t text; out jsonb := '{}'::jsonb; rows jsonb;
begin
  perform private.require_perm('admin.backup');
  foreach t in array array['services', 'grades', 'agents', 'companies', 'company_leaders', 'company_access', 'company_employees', 'tax_rule_versions', 'tax_declarations',
    'tax_assessments', 'company_penalties', 'company_payments', 'company_sanctions', 'company_charges', 'company_balances', 'pay_rule_versions', 'pay_hours', 'payslips',
    'contract_template_versions', 'contracts', 'contract_versions', 'contract_signatures', 'appointments', 'hr_absences', 'budget_accounts', 'budget_envelopes',
    'budget_movements', 'budget_requests', 'budget_contracts', 'budget_forecasts', 'announcements', 'rules_sections', 'org_units', 'org_members', 'doc_templates',
    'doc_template_versions', 'generated_documents', 'tasks', 'job_openings', 'applications', 'trainings', 'agent_trainings', 'evaluations', 'licence_types',
    'licence_requests', 'tax_controls', 'settings_versions', 'permissions', 'grade_permissions', 'service_permissions', 'user_permissions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('select coalesce(jsonb_agg(to_jsonb(x)), ''[]''::jsonb) from public.%I x', t) into rows;
    out := out || jsonb_build_object(t, rows);
  end loop;
  perform private.audit('admin_full_backup', 'export', 'complete', null, null, 'admin');
  return jsonb_build_object('generated_at', now(), 'tables', out);
end $$;

-- =============================================================================
-- 9. Tableau de bord de la direction et « À faire »
-- =============================================================================
create or replace function public.direction_stats(p_weeks int default 8)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_cur text := private.period_of(now()); w int := least(greatest(coalesce(p_weeks, 8), 2), 26); v_weeks text[];
begin
  perform private.require_perm('direction.read');
  select array_agg(private.period_of(now() - make_interval(weeks => i)) order by i desc) into v_weeks from generate_series(0, w - 1) i;
  return jsonb_build_object(
    'periode', v_cur,
    'effectif', (select count(*) from public.agents where departure_date is null and removed_at is null),
    'arrivees30', (select count(*) from public.agents where removed_at is null and arrival_date >= current_date - 30),
    'departs30', (select count(*) from public.agents where departure_date >= current_date - 30),
    'parService', coalesce((select jsonb_agg(x order by x.nombre desc) from (select coalesce(s.name, 'Sans service') as service, count(*) as nombre
       from public.agents a left join public.services s on s.id = a.service_id where a.departure_date is null and a.removed_at is null group by s.name) x), '[]'),
    'semaines', (select jsonb_agg(jsonb_build_object('periode', p,
       'heures', coalesce((select sum(h.hours) from public.pay_hours h where h.period = p), 0),
       'masse', coalesce((select sum(s.amount) from public.payslips s where s.period = p and s.status in ('valide', 'paye')), 0),
       'impots', coalesce((select sum(a.amount) from public.tax_assessments a join public.tax_declarations d on d.id = a.declaration_id where d.period = p and a.status <> 'remplacee'), 0),
       'encaisse', coalesce((select sum(pa.amount) from public.company_payments pa where pa.paid_at >= private.period_monday(p) and pa.paid_at < private.period_monday(p) + interval '7 days'), 0),
       'declarations', (select count(*) from public.tax_declarations d where d.period = p and d.status in ('submitted', 'validated')),
       'visiteurs', (select count(*) from public.visits v where v.arrived_at >= private.period_monday(p) and v.arrived_at < private.period_monday(p) + interval '7 days')) order by p)
       from unnest(v_weeks) p),
    'impayes', jsonb_build_object('montant', coalesce((select sum(amount) from public.tax_assessments where status = 'a_payer'), 0),
       'enRetard', coalesce((select sum(amount) from public.tax_assessments where status = 'a_payer' and due_at < now()), 0),
       'nombre', (select count(*) from public.tax_assessments where status = 'a_payer')),
    'entreprises', (select count(*) from public.companies where active),
    'budget', coalesce((select jsonb_agg(x order by x.solde desc) from (select b.name as compte,
       coalesce((select sum(m.amount) from public.budget_movements m where m.account_id = b.id), 0) as solde,
       coalesce((select -sum(m.amount) from public.budget_movements m where m.account_id = b.id and m.amount < 0 and m.effective_on >= date_trunc('month', current_date)), 0) as depense_mois
       from public.budget_accounts b where b.active) x), '[]'),
    'demandesEnCours', (select count(*) from public.budget_requests where status in ('recue', 'precisions')),
    'candidatures', (select count(*) from public.applications where status in ('nouvelle', 'en_examen', 'entretien')),
    'habilitationsExpirent', (select count(*) from public.agent_trainings where revoked_at is null and expires_on between current_date and current_date + 30),
    'controlesOuverts', (select count(*) from public.tax_controls where status <> 'clos'),
    'licencesEnAttente', (select count(*) from public.licence_requests where status in ('deposee', 'instruction', 'complement')),
    'tachesEnRetard', (select count(*) from public.tasks where status in ('a_faire', 'en_cours') and due_on < current_date));
end $$;

-- Ce qui attend la personne connectée (calculé selon ses droits).
create or replace function public.my_todo()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare v_agent uuid := private.my_agent_id(); items jsonb := '[]'::jsonb; n int;
begin
  if auth.uid() is null then return items; end if;
  -- Contrats à signer, entretiens à lire, habilitations qui expirent (soi-même).
  if v_agent is not null then
    select count(*) into n from public.contracts where agent_id = v_agent and status = 'a_signer';
    if n > 0 then items := items || jsonb_build_object('cle', 'contrats', 'libelle', 'Contrat à signer', 'nombre', n, 'lien', '/mes-contrats', 'priorite', 'haute'); end if;
    select count(*) into n from public.evaluations where agent_id = v_agent and status = 'partagee';
    if n > 0 then items := items || jsonb_build_object('cle', 'entretien', 'libelle', 'Compte rendu d’entretien à lire et signer', 'nombre', n, 'lien', '/mon-espace', 'priorite', 'normale'); end if;
    select count(*) into n from public.agent_trainings where agent_id = v_agent and revoked_at is null and expires_on between current_date and current_date + 30;
    if n > 0 then items := items || jsonb_build_object('cle', 'mes_habilitations', 'libelle', 'Habilitation qui expire bientôt', 'nombre', n, 'lien', '/mon-espace', 'priorite', 'haute'); end if;
  end if;
  select count(*) into n from public.tasks t where t.status in ('a_faire', 'en_cours') and (t.assignee_profile = auth.uid() or (t.assignee_service is not null and t.assignee_service = private.agent_service(v_agent)));
  if n > 0 then items := items || jsonb_build_object('cle', 'taches', 'libelle', 'Tâches à faire', 'nombre', n, 'lien', '/taches', 'priorite', 'normale'); end if;
  if private.has_perm('rh.countersign') then
    select count(*) into n from public.contracts where status = 'signe_agent';
    if n > 0 then items := items || jsonb_build_object('cle', 'contre', 'libelle', 'Contrats à contre-signer', 'nombre', n, 'lien', '/rh/contrats', 'priorite', 'haute'); end if;
  end if;
  if private.has_perm('admin.users') then
    select count(*) into n from public.profiles where status = 'pending';
    if n > 0 then items := items || jsonb_build_object('cle', 'comptes', 'libelle', 'Comptes en attente de validation', 'nombre', n, 'lien', '/admin/comptes', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('finance.declarations') then
    select count(*) into n from public.tax_declarations where status = 'submitted';
    if n > 0 then items := items || jsonb_build_object('cle', 'declarations', 'libelle', 'Déclarations à traiter', 'nombre', n, 'lien', '/fiscalite/declarations', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('budget.decide') then
    select count(*) into n from public.budget_requests where status = 'recue';
    if n > 0 then items := items || jsonb_build_object('cle', 'demandes', 'libelle', 'Demandes de moyens à traiter', 'nombre', n, 'lien', '/budget?onglet=demandes', 'priorite', 'haute'); end if;
  end if;
  if private.has_perm('budget.manage') then
    select count(*) into n from public.budget_forecasts where status = 'prevue' and due_on <= current_date + 7;
    if n > 0 then items := items || jsonb_build_object('cle', 'previsions', 'libelle', 'Prévisions à valider', 'nombre', n, 'lien', '/budget?onglet=previsions', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('security.watchlist_write') then
    select count(*) into n from public.watchlist_entries where status = 'a_valider';
    if n > 0 then items := items || jsonb_build_object('cle', 'signalements', 'libelle', 'Signalements à valider', 'nombre', n, 'lien', '/securite/signalements', 'priorite', 'haute'); end if;
  end if;
  if private.has_perm('rh.absences') then
    select count(*) into n from public.hr_absences where status = 'declaree';
    if n > 0 then items := items || jsonb_build_object('cle', 'absences', 'libelle', 'Absences à valider', 'nombre', n, 'lien', '/rh/agents', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('rh.recruit') then
    select count(*) into n from public.applications where status = 'nouvelle';
    if n > 0 then items := items || jsonb_build_object('cle', 'candidatures', 'libelle', 'Nouvelles candidatures', 'nombre', n, 'lien', '/recrutement', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('rh.trainings') then
    select count(*) into n from public.agent_trainings where revoked_at is null and expires_on between current_date and current_date + 30;
    if n > 0 then items := items || jsonb_build_object('cle', 'habilitations', 'libelle', 'Habilitations d’agents qui expirent sous 30 jours', 'nombre', n, 'lien', '/rh/formations', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('licences.manage') then
    select count(*) into n from public.licence_requests where status in ('deposee', 'instruction');
    if n > 0 then items := items || jsonb_build_object('cle', 'licences', 'libelle', 'Demandes d’autorisation à instruire', 'nombre', n, 'lien', '/autorisations', 'priorite', 'normale'); end if;
  end if;
  if private.has_perm('finance.controls') then
    select count(*) into n from public.tax_controls where status <> 'clos';
    if n > 0 then items := items || jsonb_build_object('cle', 'controles', 'libelle', 'Contrôles fiscaux en cours', 'nombre', n, 'lien', '/fiscalite/controles', 'priorite', 'normale'); end if;
  end if;
  return items;
end $$;

-- =============================================================================
-- Accès
-- =============================================================================
do $$ declare t text; begin
  foreach t in array array['tasks', 'job_openings', 'applications', 'application_notes', 'trainings', 'agent_trainings', 'evaluations', 'licence_types',
    'licence_requests', 'licence_messages', 'licence_files', 'tax_controls'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy tasks_read on public.tasks for select to authenticated using (private.can_see_task(tasks));
create policy openings_read on public.job_openings for select to authenticated using (open or private.has_perm('rh.recruit'));
create policy applications_read on public.applications for select to authenticated using (profile_id = auth.uid() or private.has_perm('rh.recruit'));
create policy application_notes_read on public.application_notes for select to authenticated using (private.has_perm('rh.recruit'));
create policy trainings_read on public.trainings for select to authenticated using (private.is_approved());
create policy agent_trainings_read on public.agent_trainings for select to authenticated
  using (private.has_any_perm(array['rh.trainings', 'rh.read']) or agent_id = private.my_agent_id());
create policy evaluations_read on public.evaluations for select to authenticated
  using (private.has_perm('rh.evaluations') or (agent_id = private.my_agent_id() and status <> 'brouillon'));
create policy licence_types_read on public.licence_types for select to authenticated using (active or private.has_perm('licences.manage'));
create policy licence_requests_read on public.licence_requests for select to authenticated using (private.can_read_licence(id));
create policy licence_messages_read on public.licence_messages for select to authenticated using (private.can_read_licence(request_id));
create policy licence_files_read on public.licence_files for select to authenticated using (private.can_read_licence(request_id));
create policy tax_controls_read on public.tax_controls for select to authenticated using (private.has_any_perm(array['finance.controls', 'finance.read']));

create or replace function private.can_read_licence_file(p_name text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.licence_files f where f.path = p_name and private.can_read_licence(f.request_id))
    or (not exists (select 1 from public.licence_files f where f.path = p_name) and auth.uid() is not null)
$$;
create policy licence_files_storage_read on storage.objects for select to authenticated using (bucket_id = 'licences' and private.can_read_licence_file(name));
create policy licence_files_storage_insert on storage.objects for insert to authenticated with check (bucket_id = 'licences' and name ~ '^[0-9a-f-]{36}/[^/]{1,160}$');

grant execute on function public.task_save(uuid, text, text, uuid, uuid, date, text, text), public.task_set_status(uuid, text), public.task_people(),
  public.job_opening_save(uuid, text, uuid, text, boolean), public.application_submit(uuid, text, text, date, text, text, text, text), public.application_withdraw(uuid),
  public.application_set_status(uuid, text, text, timestamptz), public.application_note_add(uuid, text), public.application_hire(uuid, uuid, uuid, text),
  public.training_save(uuid, text, text, text, int, boolean), public.agent_training_add(uuid, uuid, date, text, text), public.agent_training_revoke(uuid, text),
  public.evaluation_save(uuid, uuid, text, text, date, jsonb, text, text, jsonb, text), public.evaluation_share(uuid), public.evaluation_acknowledge(uuid, text),
  public.evaluation_settings_save(text[]), public.evaluation_settings(),
  public.licence_type_save(uuid, text, text, text, int, bigint, boolean, boolean), public.licence_request_submit(uuid, uuid, text, jsonb),
  public.licence_message_add(uuid, text, jsonb), public.licence_decide(uuid, text, text, date), public.licence_withdraw(uuid),
  public.tax_control_open(uuid, text, text, text), public.tax_control_draw(int, int), public.tax_control_convoke(uuid, timestamptz, text, text),
  public.tax_control_update(uuid, text, text), public.tax_control_close(uuid, text, text, bigint), public.company_controls(uuid),
  public.ranking_settings(), public.ranking_settings_save(boolean, boolean, int), public.companies_ranking(text),
  public.admin_export(text), public.admin_full_backup(), public.direction_stats(int), public.my_todo() to authenticated;
