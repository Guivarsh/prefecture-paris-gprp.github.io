-- =============================================================================
-- 0019 — Espace entreprise : charges détaillées (déduites du chiffre d'affaires
-- avec les salaires : c'est le bénéfice net qui est imposé), solde du compte,
-- et déclarants (personnes ajoutées pour faire les déclarations).
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Charges de l'entreprise (jamais supprimées : annulation motivée)
-- -----------------------------------------------------------------------------
create table public.company_charges (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  period text not null check (period ~ '^[0-9]{4}-S[0-9]{2}$'),
  spent_on date not null,
  category text not null check (category in ('achats', 'loyer', 'carburant', 'entretien', 'fournitures', 'publicite', 'assurances', 'vehicules', 'autres')),
  label text not null check (length(trim(label)) between 2 and 200),
  amount bigint not null check (amount > 0 and amount <= 100000000000),
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  cancelled_at timestamptz,
  cancel_reason text
);
create index company_charges_company_idx on public.company_charges(company_id, period);
create trigger company_charges_nodelete before delete on public.company_charges for each row execute function private.forbid_delete();

create or replace function private.can_manage_company_books(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['companies.manage', 'finance.declarations']) or private.has_company_access(p_company)
$$;

create or replace function public.company_charge_add(p_company uuid, p_spent_on date, p_category text, p_label text, p_amount bigint)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not private.can_manage_company_books(p_company) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if p_spent_on is null or p_spent_on > (now() at time zone 'Europe/Paris')::date then raise exception 'Date invalide' using errcode = '22023'; end if;
  if coalesce(p_amount, 0) <= 0 then raise exception 'Montant strictement positif requis' using errcode = '22023'; end if;
  insert into public.company_charges(company_id, period, spent_on, category, label, amount, created_by, created_by_name)
  values (p_company, private.period_of((p_spent_on + time '12:00') at time zone 'Europe/Paris'), p_spent_on, p_category, trim(p_label), p_amount,
    auth.uid(), private.actor_name())
  returning id into v_id;
  perform private.audit('company_charge_add', 'company_charges', v_id::text, null,
    jsonb_build_object('company_id', p_company, 'label', p_label, 'amount', p_amount, 'date', p_spent_on), 'entreprises');
  return v_id;
end $$;

create or replace function public.company_charge_cancel(p_charge uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.company_charges;
begin
  select * into c from public.company_charges where id = p_charge for update;
  if c.id is null then raise exception 'Charge introuvable' using errcode = 'P0002'; end if;
  if not private.can_manage_company_books(c.company_id) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if c.cancelled_at is not null then raise exception 'Charge déjà annulée' using errcode = '22023'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.company_charges set cancelled_at = now(), cancel_reason = trim(p_reason) where id = p_charge;
  perform private.audit('company_charge_cancel', 'company_charges', p_charge::text, to_jsonb(c), null, 'entreprises', p_reason);
end $$;

-- Total des charges d'une semaine (pré-remplit la déclaration).
create or replace function public.company_charges_total(p_company uuid, p_period text)
returns bigint language sql stable security definer set search_path = '' as $$
  select coalesce(sum(amount), 0)::bigint from public.company_charges
  where company_id = p_company and period = p_period and cancelled_at is null and private.can_read_company(p_company)
$$;

-- -----------------------------------------------------------------------------
-- Solde du compte (historique ; informatif, non imposé)
-- -----------------------------------------------------------------------------
create table public.company_balances (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  balance bigint not null check (abs(balance) <= 1000000000000),
  note text check (note is null or length(note) <= 300),
  declaration_id uuid,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index company_balances_company_idx on public.company_balances(company_id, created_at desc);
create trigger company_balances_nodelete before delete on public.company_balances for each row execute function private.forbid_delete();
create trigger company_balances_noupdate before update on public.company_balances for each row execute function private.forbid_update();

create or replace function public.company_balance_record(p_company uuid, p_balance bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not private.can_manage_company_books(p_company) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if p_balance is null then raise exception 'Solde requis' using errcode = '22023'; end if;
  insert into public.company_balances(company_id, balance, note, created_by) values (p_company, p_balance, nullif(trim(coalesce(p_note, '')), ''), auth.uid());
end $$;

alter table public.tax_declarations add column account_balance bigint;

drop function public.declaration_submit(uuid, text, bigint, bigint, jsonb, text, text, boolean, uuid);
create or replace function public.declaration_submit(
  p_company uuid, p_period text, p_ca bigint, p_charges bigint, p_salaries jsonb,
  p_declarant text, p_note text default null, p_no_activity boolean default false,
  p_rectifies uuid default null, p_balance bigint default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  v_calc jsonb; v_id uuid; v_prev public.tax_declarations; v_version int := 1; v_company public.companies;
begin
  if not private.can_declare(p_company) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  select * into v_company from public.companies where id = p_company for update;
  if not found then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if coalesce(trim(p_declarant), '') = '' then raise exception 'Nom du déclarant obligatoire' using errcode = '22023'; end if;
  if p_no_activity and (p_ca <> 0 or p_charges <> 0 or jsonb_array_length(coalesce(p_salaries, '[]')) > 0) then
    raise exception 'Une déclaration « sans activité » doit avoir des montants nuls' using errcode = '22023';
  end if;

  if p_rectifies is not null then
    select * into v_prev from public.tax_declarations where id = p_rectifies and company_id = p_company for update;
    if v_prev.id is null or v_prev.period <> p_period then
      raise exception 'Déclaration rectifiée introuvable pour cette période' using errcode = 'P0002';
    end if;
    if v_prev.status not in ('submitted', 'validated') then
      raise exception 'Seule une déclaration active peut être rectifiée' using errcode = '22023';
    end if;
    v_version := v_prev.version + 1;
  elsif exists (select 1 from public.tax_declarations where company_id = p_company and period = p_period
                and status in ('submitted', 'validated')) then
    raise exception 'Une déclaration existe déjà pour %. Déposer une déclaration rectificative.', p_period using errcode = '23505';
  end if;

  v_calc := private.prepare_declaration(p_company, p_period, p_ca, p_charges, p_salaries, true);
  if v_prev.id is not null then
    update public.tax_declarations set status = 'superseded' where id = v_prev.id;
    update public.tax_assessments set status = 'remplacee' where declaration_id = v_prev.id and status = 'a_payer';
  end if;

  insert into public.tax_declarations(ref, company_id, period, version, supersedes_id, rectificative, late, no_activity,
    ca, charges, masse, nb_salaries, resultat, impot_brut, impot, cotisations_brutes, cotisations, maj_pct, majoration,
    credit, total, taux_is, taux_cot, detail, salaries, exoneration, rule_version_id, declarant_name, note,
    submitted_by, deadline, account_balance)
  values (private.new_ref('DF'), p_company, p_period, v_version, v_prev.id, v_prev.id is not null,
    (v_calc ->> 'late')::boolean, coalesce(p_no_activity, false),
    p_ca, p_charges, (v_calc ->> 'masse')::bigint, (v_calc ->> 'nbSalaries')::int, (v_calc ->> 'resultat')::bigint,
    (v_calc ->> 'impotBrut')::bigint, (v_calc ->> 'impot')::bigint, (v_calc ->> 'cotisationsBrutes')::bigint,
    (v_calc ->> 'cotisations')::bigint, (v_calc ->> 'majPct')::numeric, (v_calc ->> 'majoration')::bigint,
    (v_calc ->> 'credit')::bigint, (v_calc ->> 'total')::bigint, (v_calc ->> 'tauxIS')::numeric,
    (v_calc ->> 'tauxCot')::numeric, v_calc -> 'detail', v_calc -> 'salariesInput', nullif(v_calc -> 'exoneration', 'null'::jsonb),
    (v_calc ->> 'ruleVersionId')::uuid, trim(p_declarant), p_note, auth.uid(), (v_calc ->> 'deadline')::timestamptz, p_balance)
  returning id into v_id;
  if p_balance is not null then
    insert into public.company_balances(company_id, balance, note, declaration_id, created_by)
    values (p_company, p_balance, 'Déclaré avec ' || p_period, v_id, auth.uid());
  end if;

  perform private.audit(case when v_prev.id is null then 'declaration_submit' else 'declaration_rectify' end,
    'tax_declarations', v_id::text, case when v_prev.id is not null then to_jsonb(v_prev) end,
    jsonb_build_object('period', p_period, 'total', v_calc -> 'total', 'late', v_calc -> 'late'), 'fiscalite');
  perform private.notify_perm('finance.declarations', 'fiscalite',
    'Nouvelle déclaration ' || v_company.name || ' (' || p_period || ')', null, '/fiscalite/declarations/' || v_id,
    'normal', 'tax_declarations', v_id::text, 'decl-' || v_id);
  if (v_calc ->> 'late')::boolean and (v_calc ->> 'majoration')::bigint > 0 then
    perform private.enqueue_discord('penalite_retard', 'penalite-retard-' || v_id, p_company,
      'Une majoration pour dépôt tardif a été appliquée à la déclaration ' || p_period
      || ' de ' || v_company.name || '. Consultez votre espace entreprise.', '/entreprise/' || p_company);
  end if;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Déclarants : personnes ajoutées à une entreprise pour faire les déclarations
-- (par les Finances publiques ou par le dirigeant actuel).
-- -----------------------------------------------------------------------------
alter table public.company_access drop constraint company_access_role_check;
alter table public.company_access add constraint company_access_role_check check (role in ('dirigeant', 'acces_exceptionnel', 'declarant'));
alter table public.company_access add column rp_name text check (rp_name is null or length(trim(rp_name)) between 2 and 120);

create or replace function private.is_company_leader(p_company uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.company_access a join public.profiles p on p.discord_id = a.discord_id
    where p.id = auth.uid() and p.status in ('pending', 'approved') and a.company_id = p_company and a.role = 'dirigeant'
      and not a.suspended and a.revoked_at is null and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now()))
$$;

create or replace function public.company_add_declarant(p_company uuid, p_discord text, p_name text, p_valid_until timestamptz default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not (private.has_perm('companies.manage') or private.is_company_leader(p_company)) then
    raise exception 'Seuls le dirigeant et les Finances publiques peuvent ajouter un déclarant' using errcode = '42501';
  end if;
  if coalesce(p_discord, '') !~ '^[0-9]{5,25}$' then
    raise exception 'Identifiant Discord invalide (identifiant numérique : clic droit sur le profil → Copier l''identifiant)' using errcode = '22023';
  end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if not exists (select 1 from public.companies where id = p_company) then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if exists (select 1 from public.company_access where company_id = p_company and discord_id = p_discord and revoked_at is null
             and (valid_until is null or valid_until > now())) then
    raise exception 'Cette personne a déjà accès à l''entreprise' using errcode = '23505';
  end if;
  insert into public.company_access(company_id, discord_id, role, rp_name, valid_until, reason, granted_by)
  values (p_company, p_discord, 'declarant', trim(p_name), p_valid_until, 'Déclarant ajouté par ' || private.actor_name(), auth.uid())
  returning id into v_id;
  perform private.audit('company_declarant_add', 'company_access', v_id::text, null,
    jsonb_build_object('company_id', p_company, 'discord_id', p_discord, 'name', p_name), 'entreprises');
  return v_id;
end $$;

create or replace function public.company_remove_declarant(p_access uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.company_access;
begin
  select * into a from public.company_access where id = p_access for update;
  if a.id is null or a.role <> 'declarant' then raise exception 'Déclarant introuvable' using errcode = 'P0002'; end if;
  if not (private.has_perm('companies.manage') or private.is_company_leader(a.company_id)) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  update public.company_access set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = coalesce(nullif(trim(p_reason), ''), 'Retiré')
  where id = p_access and revoked_at is null;
  perform private.audit('company_declarant_remove', 'company_access', p_access::text, to_jsonb(a), null, 'entreprises', p_reason);
end $$;

-- Le dirigeant voit les personnes ayant accès à son entreprise.
create policy access_read_leader on public.company_access for select to authenticated using (private.is_company_leader(company_id));

-- Demandes d'accès : la demande disparaît aussi une fois la personne ajoutée comme déclarant (inchangé : tout accès actif).

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.company_charges enable row level security;
alter table public.company_balances enable row level security;
revoke all on public.company_charges, public.company_balances from anon, authenticated;
grant select on public.company_charges, public.company_balances to authenticated;
create policy charges_read on public.company_charges for select to authenticated using (private.can_read_company(company_id));
create policy balances_read on public.company_balances for select to authenticated using (private.can_read_company(company_id));

grant execute on function public.company_charge_add(uuid, date, text, text, bigint), public.company_charge_cancel(uuid, text),
  public.company_charges_total(uuid, text), public.company_balance_record(uuid, bigint, text),
  public.declaration_submit(uuid, text, bigint, bigint, jsonb, text, text, boolean, uuid, bigint),
  public.company_add_declarant(uuid, text, text, timestamptz), public.company_remove_declarant(uuid, text) to authenticated;
