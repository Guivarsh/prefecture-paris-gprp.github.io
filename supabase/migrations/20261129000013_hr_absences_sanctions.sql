-- =============================================================================
-- 0013 — Absences (avec justificatifs) et sanctions / décisions RH (§7, §8).
-- =============================================================================
create table public.hr_absences (
  id uuid primary key default gen_random_uuid(),
  legacy_id text unique,
  agent_id uuid not null references public.agents(id),
  starts_on date not null,
  ends_on date not null,
  reason text not null,
  origin text not null default 'rh' check (origin in ('rh', 'agent', 'sanction')),
  status text not null default 'declaree' check (status in ('declaree', 'validee', 'refusee', 'annulee')),
  justification_path text,
  decided_by uuid references public.profiles(id), decided_by_name text, decided_at timestamptz, decision_note text,
  created_by uuid references public.profiles(id), created_by_name text, created_at timestamptz not null default now(),
  check (ends_on >= starts_on)
);
create trigger hr_absences_nodelete before delete on public.hr_absences for each row execute function private.forbid_delete();

create table public.hr_sanctions (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  agent_id uuid not null references public.agents(id),
  kind text not null check (kind in ('avertissement', 'blame', 'exclusion', 'retrogradation', 'licenciement', 'autre')),
  facts_on date,
  reason text not null,
  starts_on date, ends_on date,
  amount bigint check (amount is null or amount >= 0),
  status text not null default 'notifiee' check (status in ('notifiee', 'contestee', 'confirmee', 'annulee', 'terminee')),
  agent_observations text,
  decided_by uuid references public.profiles(id), decided_by_name text, created_at timestamptz not null default now(),
  legacy jsonb
);
create trigger hr_sanctions_nodelete before delete on public.hr_sanctions for each row execute function private.forbid_delete();
create table public.hr_sanction_events (
  id bigint generated always as identity primary key,
  sanction_id uuid not null references public.hr_sanctions(id),
  action text not null, from_status text, to_status text, note text,
  actor_id uuid references public.profiles(id), actor_name text, at timestamptz not null default now()
);

create or replace function private.notify_agent(p_agent uuid, p_category text, p_title text, p_link text)
returns void language plpgsql security definer set search_path = '' as $$
declare v uuid;
begin
  select p.id into v from public.agents a join public.profiles p on p.discord_id = a.discord_id where a.id = p_agent and p.status = 'approved';
  if v is not null then perform private.notify(v, p_category, p_title, null, p_link, 'high', 'agents', p_agent::text); end if;
end $$;

-- Absence : déclarée par les RH (validée d'office) ou demandée par l'agent (à valider).
create or replace function public.hr_absence_declare(p_agent uuid, p_from date, p_to date, p_reason text, p_justification text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_rh boolean := private.has_perm('rh.absences');
begin
  if not (v_rh or private.is_my_agent_id(p_agent)) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if p_justification is not null and split_part(p_justification, '/', 1) <> p_agent::text then raise exception 'Justificatif invalide' using errcode = '42501'; end if;
  insert into public.hr_absences(agent_id, starts_on, ends_on, reason, origin, status, justification_path, created_by, created_by_name,
    decided_by, decided_by_name, decided_at)
  values (p_agent, p_from, p_to, trim(p_reason), case when v_rh then 'rh' else 'agent' end, case when v_rh then 'validee' else 'declaree' end,
    p_justification, auth.uid(), private.actor_name(), case when v_rh then auth.uid() end, case when v_rh then private.actor_name() end, case when v_rh then now() end)
  returning id into v;
  perform private.audit('absence_declare', 'hr_absences', v::text, null, jsonb_build_object('agent', p_agent, 'du', p_from, 'au', p_to), 'rh', p_reason);
  if not v_rh then perform private.notify_perm('rh.absences', 'rh', 'Demande d''absence à traiter', p_reason, '/rh/agents/' || p_agent, 'normal', 'hr_absences', v::text, 'abs-' || v); end if;
  return v;
end $$;

create or replace function public.hr_absence_decide(p_id uuid, p_status text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hr_absences;
begin
  perform private.require_perm('rh.absences');
  if p_status not in ('validee', 'refusee', 'annulee') then raise exception 'Statut invalide' using errcode = '22023'; end if;
  if p_status <> 'validee' and coalesce(trim(p_note), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into a from public.hr_absences where id = p_id for update;
  if a.id is null or a.status = 'annulee' then raise exception 'Absence introuvable ou annulée' using errcode = 'P0002'; end if;
  update public.hr_absences set status = p_status, decided_by = auth.uid(), decided_by_name = private.actor_name(), decided_at = now(), decision_note = p_note where id = p_id;
  perform private.audit('absence_' || p_status, 'hr_absences', p_id::text, jsonb_build_object('status', a.status), jsonb_build_object('status', p_status), 'rh', p_note);
  perform private.notify_agent(a.agent_id, 'rh', 'Votre absence du ' || to_char(a.starts_on, 'DD/MM') || ' : ' || p_status, '/mon-espace');
end $$;

create or replace function public.hr_sanction_create(p_agent uuid, p_kind text, p_reason text, p_facts date, p_from date, p_to date, p_amount bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v uuid; v_ref text := private.new_ref('SD');
begin
  perform private.require_perm('rh.sanctions');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if private.is_my_agent_id(p_agent) then raise exception 'Vous ne pouvez pas prononcer une sanction vous concernant' using errcode = '42501'; end if;
  insert into public.hr_sanctions(ref, agent_id, kind, facts_on, reason, starts_on, ends_on, amount, decided_by, decided_by_name)
  values (v_ref, p_agent, p_kind, p_facts, trim(p_reason), p_from, p_to, p_amount, auth.uid(), private.actor_name()) returning id into v;
  insert into public.hr_sanction_events(sanction_id, action, to_status, note, actor_id, actor_name) values (v, 'notification', 'notifiee', p_reason, auth.uid(), private.actor_name());
  -- Une exclusion temporaire crée l'absence correspondante.
  if p_kind = 'exclusion' and p_from is not null then
    insert into public.hr_absences(agent_id, starts_on, ends_on, reason, origin, status, created_by, created_by_name, decided_by, decided_by_name, decided_at)
    values (p_agent, p_from, coalesce(p_to, p_from), 'Exclusion temporaire de fonctions (sanction ' || v_ref || ')', 'sanction', 'validee',
      auth.uid(), private.actor_name(), auth.uid(), private.actor_name(), now());
  end if;
  perform private.audit('hr_sanction_create', 'hr_sanctions', v::text, null, jsonb_build_object('agent', p_agent, 'kind', p_kind), 'rh', p_reason);
  perform private.notify_agent(p_agent, 'rh', 'Décision RH ' || v_ref || ' : vous pouvez présenter vos observations', '/mon-espace');
  return v;
end $$;

-- Observations de l'agent (contradictoire), une fois.
create or replace function public.hr_sanction_observe(p_id uuid, p_text text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.hr_sanctions;
begin
  select * into s from public.hr_sanctions where id = p_id for update;
  if s.id is null or not private.is_my_agent_id(s.agent_id) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if s.agent_observations is not null then raise exception 'Observations déjà présentées' using errcode = '22023'; end if;
  if coalesce(trim(p_text), '') = '' then raise exception 'Observations vides' using errcode = '22023'; end if;
  update public.hr_sanctions set agent_observations = trim(p_text), status = case when status = 'notifiee' then 'contestee' else status end where id = p_id;
  insert into public.hr_sanction_events(sanction_id, action, from_status, to_status, note, actor_id, actor_name)
  values (p_id, 'observations', s.status, case when s.status = 'notifiee' then 'contestee' else s.status end, p_text, auth.uid(), private.actor_name());
  perform private.notify_perm('rh.sanctions', 'rh', 'Observations reçues sur ' || s.ref, null, '/rh/agents/' || s.agent_id, 'normal', 'hr_sanctions', p_id::text, 'obs-' || p_id);
end $$;

create or replace function public.hr_sanction_transition(p_id uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.hr_sanctions;
begin
  perform private.require_perm('rh.sanctions');
  if coalesce(trim(p_note), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if p_status not in ('confirmee', 'annulee', 'terminee') then raise exception 'Statut invalide' using errcode = '22023'; end if;
  select * into s from public.hr_sanctions where id = p_id for update;
  if s.id is null or s.status in ('annulee', 'terminee') then raise exception 'Sanction introuvable ou close' using errcode = 'P0002'; end if;
  update public.hr_sanctions set status = p_status where id = p_id;
  if p_status = 'annulee' then
    update public.hr_absences set status = 'annulee', decision_note = 'Sanction ' || s.ref || ' annulée' where origin = 'sanction' and agent_id = s.agent_id
      and reason like '%' || s.ref || '%' and status <> 'annulee';
  end if;
  insert into public.hr_sanction_events(sanction_id, action, from_status, to_status, note, actor_id, actor_name) values (p_id, 'decision', s.status, p_status, p_note, auth.uid(), private.actor_name());
  perform private.audit('hr_sanction_' || p_status, 'hr_sanctions', p_id::text, jsonb_build_object('status', s.status), jsonb_build_object('status', p_status), 'rh', p_note);
  perform private.notify_agent(s.agent_id, 'rh', 'Décision RH ' || s.ref || ' : ' || p_status, '/mon-espace');
end $$;

-- Justificatifs : hr-files/<agent_id>/justificatifs/… (agent concerné ou RH).
create policy hr_files_insert_justif on storage.objects for insert to authenticated
  with check (bucket_id = 'hr-files' and (storage.foldername(name))[2] = 'justificatifs'
              and (private.has_perm('rh.absences') or private.is_my_agent_id(private.safe_uuid((storage.foldername(name))[1]))));

alter table public.hr_absences enable row level security;
alter table public.hr_sanctions enable row level security;
alter table public.hr_sanction_events enable row level security;
revoke all on public.hr_absences, public.hr_sanctions, public.hr_sanction_events from anon, authenticated;
grant select on public.hr_absences, public.hr_sanctions, public.hr_sanction_events to authenticated;
create policy absences_rh on public.hr_absences for select to authenticated using (private.has_any_perm(array['rh.read', 'rh.absences']));
create policy absences_self on public.hr_absences for select to authenticated using (private.is_my_agent_id(agent_id));
create policy sanctions_rh on public.hr_sanctions for select to authenticated using (private.has_any_perm(array['rh.sanctions', 'rh.read']));
create policy sanctions_self on public.hr_sanctions for select to authenticated using (private.is_my_agent_id(agent_id));
create policy sanction_events_rh on public.hr_sanction_events for select to authenticated
  using (exists (select 1 from public.hr_sanctions s where s.id = sanction_id and (private.has_any_perm(array['rh.sanctions', 'rh.read']) or private.is_my_agent_id(s.agent_id))));

grant execute on function public.hr_absence_declare(uuid, date, date, text, text), public.hr_absence_decide(uuid, text, text),
  public.hr_sanction_create(uuid, text, text, date, date, date, bigint), public.hr_sanction_observe(uuid, text),
  public.hr_sanction_transition(uuid, text, text) to authenticated;

-- Identifiants d'origine pour l'import idempotent de la sauvegarde.
alter table public.visitors add column legacy_id text unique;
alter table public.expected_visitors add column legacy_id text unique;
alter table public.availability_settings add column legacy_id text unique;
