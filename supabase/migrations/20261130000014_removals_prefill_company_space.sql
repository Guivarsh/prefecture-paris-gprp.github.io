-- =============================================================================
-- 0014 — Suppression des effectifs, grades et services ; pré-remplissage des
-- contrats ; espace dirigeant (salaires des employés, imposition visible).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Suppression : réelle si aucun historique, sinon retrait des listes (conservé).
-- -----------------------------------------------------------------------------
alter table public.agents add column removed_at timestamptz, add column removed_reason text, add column removed_by uuid references public.profiles(id);

create or replace function private.forbid_delete()
returns trigger language plpgsql as $$
begin
  if current_setting('app.allow_delete', true) = tg_table_name then return old; end if;
  raise exception 'Suppression interdite sur % : les historiques sont conservés', tg_table_name using errcode = '42501';
end $$;

create or replace function private.agent_has_history(p_agent uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.contracts where agent_id = p_agent)
      or exists (select 1 from public.payslips where agent_id = p_agent)
      or exists (select 1 from public.pay_hours where agent_id = p_agent)
      or exists (select 1 from public.hr_absences where agent_id = p_agent)
      or exists (select 1 from public.hr_sanctions where agent_id = p_agent)
      or exists (select 1 from public.appointments where host_agent_id = p_agent)
      or exists (select 1 from public.visits where requested_agent_id = p_agent)
      or exists (select 1 from public.documents where agent_id = p_agent)
      or exists (select 1 from public.agents where superior_id = p_agent)
$$;

-- Retourne 'supprime' (aucune trace) ou 'retire' (masqué, historique conservé).
create or replace function public.rh_agent_remove(p_id uuid, p_reason text)
returns text language plpgsql security definer set search_path = '' as $$
declare a public.agents;
begin
  perform private.require_perm('rh.write');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into a from public.agents where id = p_id for update;
  if a.id is null then raise exception 'Fiche introuvable' using errcode = 'P0002'; end if;
  if private.is_my_agent_id(p_id) then raise exception 'Vous ne pouvez pas supprimer votre propre fiche' using errcode = '42501'; end if;
  perform private.audit('agent_remove', 'agents', p_id::text, to_jsonb(a), null, 'rh', p_reason);
  if not private.agent_has_history(p_id) then
    perform set_config('app.allow_delete', 'agent_history', true);
    delete from public.agent_history where agent_id = p_id;
    delete from public.availability_slots where agent_id = p_id;
    delete from public.availability_settings where agent_id = p_id;
    delete from public.availability_exceptions where agent_id = p_id;
    perform set_config('app.allow_delete', 'agents', true);
    delete from public.agents where id = p_id;
    perform set_config('app.allow_delete', '', true);
    return 'supprime';
  end if;
  update public.agents set removed_at = now(), removed_reason = p_reason, removed_by = auth.uid(),
    departure_date = coalesce(departure_date, current_date), departure_reason = coalesce(departure_reason, p_reason) where id = p_id;
  insert into public.agent_history(agent_id, action, changes, reason, actor_id, actor_name)
  values (p_id, 'depart', jsonb_build_object('retire_des_listes', true), p_reason, auth.uid(), private.actor_name());
  return 'retire';
end $$;

create or replace function public.rh_agent_restore(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('rh.write');
  update public.agents set removed_at = null, removed_reason = null, removed_by = null where id = p_id and removed_at is not null;
  if not found then raise exception 'Fiche introuvable ou non retirée' using errcode = 'P0002'; end if;
  perform private.audit('agent_restore', 'agents', p_id::text, null, null, 'rh');
end $$;

alter table public.grades add column removed_at timestamptz;
alter table public.services add column removed_at timestamptz;

create or replace function public.admin_remove_grade(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare g public.grades;
begin
  perform private.require_perm('admin.settings');
  select * into g from public.grades where id = p_id for update;
  if g.id is null then raise exception 'Grade introuvable' using errcode = 'P0002'; end if;
  perform private.audit('grade_remove', 'grades', p_id::text, to_jsonb(g), null, 'admin');
  if not exists (select 1 from public.agents where grade_id = p_id) and not exists (select 1 from public.profiles where grade_id = p_id) then
    delete from public.grades where id = p_id;
    return 'supprime';
  end if;
  update public.grades set active = false, removed_at = now() where id = p_id;
  return 'retire';
end $$;

create or replace function public.admin_remove_service(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
declare s public.services;
begin
  perform private.require_perm('admin.settings');
  select * into s from public.services where id = p_id for update;
  if s.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  perform private.audit('service_remove', 'services', p_id::text, to_jsonb(s), null, 'admin');
  if not exists (select 1 from public.agents where service_id = p_id) and not exists (select 1 from public.profiles where service_id = p_id)
     and not exists (select 1 from public.grades where service_id = p_id) and not exists (select 1 from public.appointments where service_id = p_id)
     and not exists (select 1 from public.visits where requested_service_id = p_id) and not exists (select 1 from public.conversation_services where service_id = p_id) then
    delete from public.services where id = p_id;
    return 'supprime';
  end if;
  update public.services set active = false, removed_at = now() where id = p_id;
  return 'retire';
end $$;

create or replace function public.admin_restore_referential(p_kind text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('admin.settings');
  if p_kind = 'grade' then update public.grades set active = true, removed_at = null where id = p_id;
  elsif p_kind = 'service' then update public.services set active = true, removed_at = null where id = p_id;
  else raise exception 'Type invalide' using errcode = '22023'; end if;
end $$;

-- L'annuaire n'affiche plus les fiches retirées.
create or replace function public.agent_directory()
returns table (id uuid, matricule text, full_name text, grade_id uuid, service_id uuid, poste text, active boolean)
language sql stable security definer set search_path = '' as $$
  select a.id, a.matricule, a.first_name || ' ' || upper(a.last_name), a.grade_id, a.service_id, a.position, a.departure_date is null
  from public.agents a where private.is_approved() and a.removed_at is null
  order by a.last_name, a.first_name
$$;

-- -----------------------------------------------------------------------------
-- Pré-remplissage d'un contrat : poste, taux (contrat ou grade), horaires et
-- valeurs par défaut du modèle.
-- -----------------------------------------------------------------------------
create or replace function public.contract_prefill(p_agent uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.agents; t public.contract_template_versions := private.current_contract_template();
  r public.pay_rule_versions := private.current_pay_rules(); v_rate jsonb; v_grade text; v_service text; v_sup text;
begin
  perform private.require_perm('rh.contracts');
  select * into a from public.agents where id = p_agent;
  if a.id is null then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  v_rate := private.agent_rate(p_agent, r.params);
  select name into v_grade from public.grades where id = a.grade_id;
  select name into v_service from public.services where id = a.service_id;
  select first_name || ' ' || upper(last_name) into v_sup from public.agents where id = a.superior_id;
  return jsonb_strip_nulls(jsonb_build_object(
    'nom', a.first_name || ' ' || upper(a.last_name), 'discordId', a.discord_id, 'naissance', a.birth_date, 'adresse', a.address,
    'email', a.email, 'telephone', a.phone, 'poste', coalesce(a.position, v_grade), 'service', v_service, 'superieur', v_sup,
    'priseFonctions', coalesce(a.start_date, a.arrival_date, current_date), 'type', 'CDI',
    'taux', (v_rate ->> 'taux')::numeric, 'heures', (r.params ->> 'plafondHeures')::numeric,
    'horaires', coalesce(t.fields ->> 'horaires', '21H – 23H'), 'essai', t.fields ->> 'essai'))
    || coalesce(t.fields -> '__defaults', '{}'::jsonb)
    || jsonb_build_object('_tauxSource', v_rate ->> 'source');
end $$;

-- -----------------------------------------------------------------------------
-- Espace dirigeant : salaires habituels des employés, imposition visible.
-- -----------------------------------------------------------------------------
alter table public.company_employees add column weekly_salary bigint check (weekly_salary is null or weekly_salary >= 0);

create or replace function public.company_employee_set_salary(p_employee uuid, p_salary bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  select company_id into v_company from public.company_employees where id = p_employee and left_at is null;
  if v_company is null then raise exception 'Salarié introuvable ou sorti' using errcode = 'P0002'; end if;
  if not (private.has_perm('companies.manage') or private.has_company_access(v_company)) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if p_salary is not null and p_salary < 0 then raise exception 'Salaire invalide' using errcode = '22023'; end if;
  update public.company_employees set weekly_salary = p_salary where id = p_employee;
  perform private.audit('employee_salary', 'company_employees', p_employee::text, null, jsonb_build_object('salaire', p_salary), 'entreprises');
end $$;

-- Règles fiscales en vigueur lisibles par les dirigeants (pour comprendre leur imposition).
create policy tax_rules_company on public.tax_rule_versions for select to authenticated
  using (exists (select 1 from public.my_companies()));

-- Situation fiscale de l'entreprise : exonération en cours, prochaine échéance, dernières déclarations.
create or replace function public.company_tax_overview(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare r public.tax_rule_versions := private.current_tax_rules(); v_period text; v_exo jsonb; v_due bigint;
begin
  if not private.can_read_company(p_company) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  v_period := private.period_add(private.period_of(now()), -1);
  v_exo := private.exemption_for(p_company, v_period, r.params, false);
  select coalesce(sum(amount), 0) into v_due from public.tax_assessments where company_id = p_company and status = 'a_payer';
  return jsonb_build_object(
    'period', v_period,
    'deadline', private.period_deadline(v_period, (r.params ->> 'delaiJours')::int),
    'declared', exists (select 1 from public.tax_declarations where company_id = p_company and period = v_period and status in ('submitted', 'validated')),
    'exemption', v_exo,
    'rules', jsonb_build_object('version', r.version, 'baremeIS', r.params -> 'baremeIS', 'baremeCot', r.params -> 'baremeCot',
      'baremeCotBase', r.params ->> 'baremeCotBase', 'majoration', r.params -> 'majoration', 'delaiJours', r.params -> 'delaiJours',
      'delaiPaiementJours', r.params -> 'delaiPaiementJours'),
    'amountDue', v_due,
    'activeEmployees', (select count(*) from public.company_employees where company_id = p_company and left_at is null),
    'weeklyPayroll', (select coalesce(sum(weekly_salary), 0) from public.company_employees where company_id = p_company and left_at is null));
end $$;

grant execute on function public.rh_agent_remove(uuid, text), public.rh_agent_restore(uuid), public.admin_remove_grade(uuid),
  public.admin_remove_service(uuid), public.admin_restore_referential(text, uuid), public.contract_prefill(uuid),
  public.company_employee_set_salary(uuid, bigint), public.company_tax_overview(uuid) to authenticated;
