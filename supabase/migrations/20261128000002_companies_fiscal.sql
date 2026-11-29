-- =============================================================================
-- 0002 — Entreprises, dirigeants, accès, salariés, fiscalité hebdomadaire,
-- bulletins d'imposition, paiements, pénalités, sanctions, file Discord.
--
-- Règle fondamentale : toutes les données sont rattachées à `company_id`,
-- jamais à l'identifiant Discord du dirigeant. Changer de dirigeant ne crée,
-- ne déplace ni ne supprime aucune donnée.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Périodes hebdomadaires ISO (« AAAA-Snn ») — fuseau Europe/Paris
-- -----------------------------------------------------------------------------
create or replace function private.period_monday(p_period text)
returns date language plpgsql immutable as $$
begin
  if p_period !~ '^[0-9]{4}-S[0-9]{2}$' then
    raise exception 'Période invalide : % (format attendu AAAA-Snn)', p_period using errcode = '22023';
  end if;
  return to_date(substr(p_period, 1, 4) || '-' || substr(p_period, 7, 2), 'IYYY-IW');
end $$;

create or replace function private.period_of(p_ts timestamptz)
returns text language sql stable as $$
  select to_char((p_ts at time zone 'Europe/Paris')::date, 'IYYY-"S"IW')
$$;

create or replace function private.period_add(p_period text, p_weeks int)
returns text language sql immutable as $$
  select to_char(private.period_monday(p_period) + 7 * p_weeks, 'IYYY-"S"IW')
$$;

create or replace function private.period_diff(p_a text, p_b text)
returns int language sql immutable as $$
  select ((private.period_monday(p_a) - private.period_monday(p_b)) / 7)::int
$$;

-- Échéance de dépôt (exclusive) : lundi de la semaine suivante + delai_jours,
-- à 00:00 Europe/Paris. Avec delaiJours = 2 : mardi 23:59:59 inclus.
create or replace function private.period_deadline(p_period text, p_delai_jours int)
returns timestamptz language sql stable as $$
  select ((private.period_monday(p_period) + 7 + p_delai_jours)::timestamp at time zone 'Europe/Paris')
$$;

-- -----------------------------------------------------------------------------
-- Règles fiscales versionnées (barèmes importés de la sauvegarde, jamais
-- inventés). Une déclaration référence la version utilisée.
-- -----------------------------------------------------------------------------
create table public.tax_rule_versions (
  id uuid primary key default gen_random_uuid(),
  version int not null unique,
  params jsonb not null,
  reason text not null,
  source text not null default 'admin' check (source in ('admin', 'import')),
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (params ? 'baremeIS' and params ? 'baremeCot' and params ? 'majoration' and params ? 'delaiJours')
);

create or replace function private.current_tax_rules()
returns public.tax_rule_versions language sql stable security definer
set search_path = '' as $$
  select * from public.tax_rule_versions order by version desc limit 1
$$;

-- -----------------------------------------------------------------------------
-- Entreprises
-- -----------------------------------------------------------------------------
create sequence public.company_code_seq;

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  code text not null unique default ('ENT-' || lpad(nextval('public.company_code_seq')::text, 6, '0')),
  legacy_id text unique,
  name text not null check (length(name) between 1 and 160),
  activity text,
  aliases text[] not null default '{}',
  exemption_mode text not null default 'auto' check (exemption_mode in ('auto', 'accordee', 'aucune')),
  activity_start_period text check (activity_start_period ~ '^[0-9]{4}-S[0-9]{2}$'),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger companies_touch before update on public.companies for each row execute function private.touch_updated_at();

-- Historique des dirigeants : jamais supprimé. Un seul dirigeant courant.
create table public.company_leaders (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  discord_id text not null check (discord_id ~ '^[0-9]{5,25}$'),
  rp_name text not null,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  reason text,
  end_reason text,
  changed_by uuid references public.profiles(id),
  changed_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);
create unique index company_leaders_current_uq on public.company_leaders(company_id) where ended_at is null;
create index company_leaders_discord_idx on public.company_leaders(discord_id);

-- Accès explicites compte ↔ entreprise, avec rôle et période de validité.
-- La relation est portée par l'identifiant Discord vérifié par OAuth (non
-- modifiable par l'utilisateur), jamais par un pseudonyme.
create table public.company_access (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  discord_id text not null check (discord_id ~ '^[0-9]{5,25}$'),
  role text not null check (role in ('dirigeant', 'acces_exceptionnel')),
  leader_id uuid references public.company_leaders(id),
  valid_from timestamptz not null default now(),
  valid_until timestamptz,
  suspended boolean not null default false,
  reason text,
  granted_by uuid references public.profiles(id),
  granted_at timestamptz not null default now(),
  revoked_at timestamptz,
  revoked_by uuid references public.profiles(id),
  revoke_reason text
);
create index company_access_discord_idx on public.company_access(discord_id);
create index company_access_company_idx on public.company_access(company_id);

-- Vrai si l'utilisateur a un accès entreprise actif à cet instant.
create or replace function private.has_company_access(p_company uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select exists (
    select 1 from public.company_access a
    join public.profiles p on p.discord_id = a.discord_id
    where p.id = auth.uid()
      and p.status in ('pending', 'approved')
      and a.company_id = p_company
      and not a.suspended and a.revoked_at is null
      and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())
  )
$$;

-- Lecture des données financières d'une entreprise.
create or replace function private.can_read_company(p_company uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select private.has_any_perm(array['finance.read', 'companies.manage']) or private.has_company_access(p_company)
$$;

-- Déclarer pour l'entreprise : dirigeant actuel / accès exceptionnel, ou agent habilité.
create or replace function private.can_declare(p_company uuid)
returns boolean language sql stable security definer
set search_path = '' as $$
  select private.has_perm('finance.declarations') or private.has_company_access(p_company)
$$;

-- Entreprises accessibles à l'utilisateur (espace dirigeant).
create or replace function public.my_companies()
returns table (company_id uuid, code text, name text, role text, valid_until timestamptz)
language sql stable security definer
set search_path = '' as $$
  select c.id, c.code, c.name, a.role, a.valid_until
  from public.company_access a
  join public.profiles p on p.discord_id = a.discord_id
  join public.companies c on c.id = a.company_id
  where p.id = auth.uid() and p.status in ('pending', 'approved')
    and not a.suspended and a.revoked_at is null
    and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())
  order by c.name
$$;

-- -----------------------------------------------------------------------------
-- Salariés des entreprises : jamais supprimés, passage en « ancien salarié ».
-- -----------------------------------------------------------------------------
create table public.company_employees (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  full_name text not null check (length(full_name) between 1 and 160),
  discord_id text check (discord_id ~ '^[0-9]{5,25}$'),
  position text,
  hired_at date,
  left_at date,
  left_reason text,
  created_at timestamptz not null default now(),
  created_by uuid references public.profiles(id),
  check (left_at is null or hired_at is null or left_at >= hired_at)
);
create index company_employees_company_idx on public.company_employees(company_id, left_at);

-- Fenêtres d'exonération de démarrage (explicites et historisées).
create table public.company_exemption_windows (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  start_period text not null check (start_period ~ '^[0-9]{4}-S[0-9]{2}$'),
  periods int not null check (periods between 1 and 52),
  degressive boolean not null,
  rate_is numeric not null check (rate_is between 0 and 100),
  rate_cot numeric not null check (rate_cot between 0 and 100),
  source text not null check (source in ('auto', 'accordee', 'import')),
  reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  unique (company_id, start_period)
);

-- -----------------------------------------------------------------------------
-- Calcul fiscal — source unique de vérité (aperçu ET enregistrement).
-- Formules reconstituées et vérifiées sur la sauvegarde (docs/AUDIT_ET_PLAN.md).
-- -----------------------------------------------------------------------------
-- Barème progressif, arrondi par tranche. Retourne {total, tranches[]}.
create or replace function private.progressive(p_amount numeric, p_bareme jsonb)
returns jsonb language plpgsql immutable as $$
declare
  t jsonb; v_prev numeric := 0; v_hi numeric; v_base numeric; v_m bigint; v_total bigint := 0;
  v_rows jsonb := '[]'::jsonb;
begin
  if p_amount is null or p_amount <= 0 then
    return jsonb_build_object('total', 0, 'tranches', v_rows);
  end if;
  for t in select * from jsonb_array_elements(p_bareme) loop
    exit when p_amount <= v_prev;
    v_hi := nullif(t ->> 'jusqua', '')::numeric;
    v_base := coalesce(least(p_amount, v_hi), p_amount) - v_prev;
    v_m := round(v_base * (t ->> 'taux')::numeric / 100);
    v_total := v_total + v_m;
    v_rows := v_rows || jsonb_build_object('de', v_prev, 'a', v_hi, 'base', v_base,
      'taux', (t ->> 'taux')::numeric, 'libelle', coalesce(t ->> 'libelle', ''), 'montant', v_m);
    exit when v_hi is null;
    v_prev := v_hi;
  end loop;
  return jsonb_build_object('total', v_total, 'tranches', v_rows);
end $$;

-- Agrège les tranches de plusieurs calculs (cotisations individuelles).
create or replace function private.merge_tranches(p_acc jsonb, p_add jsonb)
returns jsonb language sql immutable as $$
  select coalesce(jsonb_agg(x order by (x ->> 'de')::numeric), '[]'::jsonb) from (
    select jsonb_build_object('de', de, 'a', a, 'taux', taux, 'libelle', libelle,
      'base', sum(base), 'montant', sum(montant)) as x
    from (
      select (e ->> 'de')::numeric de, nullif(e ->> 'a', '')::numeric a, (e ->> 'taux')::numeric taux,
             e ->> 'libelle' libelle, (e ->> 'base')::numeric base, (e ->> 'montant')::numeric montant
      from jsonb_array_elements(coalesce(p_acc, '[]') || coalesce(p_add, '[]')) e
    ) s group by de, a, taux, libelle
  ) q
$$;

-- p_salaries : [{ "nom": text, "salaire": int }]
-- p_exo : null ou { "rang": int, "sur": int, "degressif": bool, "exoIS": num, "exoCot": num, "fin": text }
create or replace function private.compute_declaration(
  p_params jsonb, p_ca bigint, p_charges bigint, p_salaries jsonb, p_exo jsonb, p_maj_pct numeric,
  p_credit bigint default 0)
returns jsonb language plpgsql immutable as $$
declare
  v_masse bigint; v_resultat bigint; v_is jsonb; v_cot jsonb := jsonb_build_object('total', 0, 'tranches', '[]'::jsonb);
  v_cot_base text := coalesce(p_params ->> 'baremeCotBase', 'individuel');
  s jsonb; v_one jsonb; v_sal_rows jsonb := '[]'::jsonb;
  v_impot_brut bigint; v_cot_brut bigint; v_impot bigint; v_cotis bigint;
  v_f numeric; v_tis numeric; v_tcot numeric; v_mis bigint := 0; v_mcot bigint := 0;
  v_maj bigint; v_exo_out jsonb := null;
begin
  if p_ca < 0 or p_charges < 0 then
    raise exception 'Montants négatifs interdits' using errcode = '22023';
  end if;
  select coalesce(sum((x ->> 'salaire')::bigint), 0) into v_masse from jsonb_array_elements(coalesce(p_salaries, '[]')) x;
  if exists (select 1 from jsonb_array_elements(coalesce(p_salaries, '[]')) x where (x ->> 'salaire')::bigint < 0) then
    raise exception 'Salaire négatif interdit' using errcode = '22023';
  end if;
  v_resultat := p_ca - p_charges - v_masse;
  v_is := private.progressive(v_resultat, p_params -> 'baremeIS');
  v_impot_brut := (v_is ->> 'total')::bigint;

  if v_cot_base = 'masse' then
    v_cot := private.progressive(v_masse, p_params -> 'baremeCot');
  else
    for s in select * from jsonb_array_elements(coalesce(p_salaries, '[]')) loop
      v_one := private.progressive((s ->> 'salaire')::numeric, p_params -> 'baremeCot');
      v_cot := jsonb_build_object('total', (v_cot ->> 'total')::bigint + (v_one ->> 'total')::bigint,
        'tranches', private.merge_tranches(v_cot -> 'tranches', v_one -> 'tranches'));
      v_sal_rows := v_sal_rows || jsonb_build_object('nom', s ->> 'nom', 'salaire', (s ->> 'salaire')::bigint,
        'cotisation', (v_one ->> 'total')::bigint,
        'taux', case when (s ->> 'salaire')::numeric > 0
                then round((v_one ->> 'total')::numeric * 100 / (s ->> 'salaire')::numeric, 2) else 0 end);
    end loop;
  end if;
  v_cot_brut := (v_cot ->> 'total')::bigint;

  v_impot := v_impot_brut; v_cotis := v_cot_brut;
  if p_exo is not null then
    v_f := case when (p_exo ->> 'degressif')::boolean
                then ((p_exo ->> 'sur')::numeric - (p_exo ->> 'rang')::numeric + 1) / (p_exo ->> 'sur')::numeric
                else 1 end;
    v_tis := round((p_exo ->> 'exoIS')::numeric * v_f, 1);
    v_tcot := round((p_exo ->> 'exoCot')::numeric * v_f, 1);
    v_mis := round(v_impot_brut * v_tis / 100);
    v_mcot := round(v_cot_brut * v_tcot / 100);
    v_impot := v_impot_brut - v_mis;
    v_cotis := v_cot_brut - v_mcot;
    v_exo_out := jsonb_build_object('rang', (p_exo ->> 'rang')::int, 'sur', (p_exo ->> 'sur')::int,
      'fin', p_exo ->> 'fin', 'degressif', (p_exo ->> 'degressif')::boolean,
      'tauxIS', v_tis, 'tauxCot', v_tcot, 'impotBrut', v_impot_brut, 'cotisationsBrutes', v_cot_brut,
      'montantIS', v_mis, 'montantCot', v_mcot);
  end if;

  v_maj := round((v_impot + v_cotis) * coalesce(p_maj_pct, 0) / 100);
  return jsonb_build_object(
    'ca', p_ca, 'charges', p_charges, 'masse', v_masse, 'resultat', v_resultat,
    'nbSalaries', jsonb_array_length(coalesce(p_salaries, '[]')),
    'impotBrut', v_impot_brut, 'cotisationsBrutes', v_cot_brut,
    'impot', v_impot, 'cotisations', v_cotis,
    'tauxIS', case when v_resultat > 0 then round(v_impot_brut::numeric * 100 / v_resultat, 2) else 0 end,
    'tauxCot', case when v_masse > 0 then round(v_cot_brut::numeric * 100 / v_masse, 2) else 0 end,
    'majPct', coalesce(p_maj_pct, 0), 'majoration', v_maj, 'credit', coalesce(p_credit, 0),
    'total', v_impot + v_cotis + v_maj - coalesce(p_credit, 0),
    'exoneration', v_exo_out,
    'detail', jsonb_build_object('is', v_is -> 'tranches', 'cot', v_cot -> 'tranches',
      'cotBase', v_cot_base, 'salaries', v_sal_rows));
end $$;

-- Exonération applicable à une entreprise pour une période (ouvre la fenêtre
-- automatique à la première déclaration si le mode est « auto »).
create or replace function private.exemption_for(p_company uuid, p_period text, p_params jsonb, p_open boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  w public.company_exemption_windows; v_mode text; v_start text; v_rank int; v_created timestamptz;
begin
  if not coalesce((p_params ->> 'exoActive')::boolean, false) then return null; end if;
  select exemption_mode, activity_start_period, created_at into v_mode, v_start, v_created
    from public.companies where id = p_company;
  select * into w from public.company_exemption_windows
    where company_id = p_company and start_period <= p_period order by start_period desc limit 1;
  -- Mode « auto » : une seule fenêtre automatique, débutant au début d'activité
  -- ou, à défaut, à la semaine de création (au plus tôt au début du suivi).
  -- Règle déduite de la sauvegarde (20 entreprises). D'autres fenêtres ne
  -- peuvent être ouvertes que par décision (« accordee »).
  if w.id is null and v_mode = 'auto'
     and not exists (select 1 from public.company_exemption_windows where company_id = p_company) then
    v_start := coalesce(v_start, greatest(private.period_of(v_created), coalesce(p_params ->> 'debutSuivi', '0000-S00')));
    if v_start > p_period then return null; end if;
    if p_open then
      insert into public.company_exemption_windows(company_id, start_period, periods, degressive, rate_is, rate_cot, source, reason)
      values (p_company, v_start, (p_params ->> 'exoPeriodes')::int, (p_params ->> 'exoDegressif')::boolean,
              (p_params ->> 'exoIS')::numeric, (p_params ->> 'exoCot')::numeric, 'auto', 'Première déclaration')
      returning * into w;
    else
      w.start_period := v_start; w.periods := (p_params ->> 'exoPeriodes')::int;
      w.degressive := (p_params ->> 'exoDegressif')::boolean;
      w.rate_is := (p_params ->> 'exoIS')::numeric; w.rate_cot := (p_params ->> 'exoCot')::numeric;
    end if;
  end if;
  if w.start_period is null then return null; end if;
  v_rank := private.period_diff(p_period, w.start_period) + 1;
  if v_rank < 1 or v_rank > w.periods then return null; end if;
  return jsonb_build_object('rang', v_rank, 'sur', w.periods, 'degressif', w.degressive,
    'exoIS', w.rate_is, 'exoCot', w.rate_cot, 'fin', private.period_add(w.start_period, w.periods - 1));
end $$;

-- -----------------------------------------------------------------------------
-- Déclarations
-- -----------------------------------------------------------------------------
create table public.tax_declarations (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  legacy_id text unique,
  company_id uuid not null references public.companies(id) on delete restrict,
  period text not null check (period ~ '^[0-9]{4}-S[0-9]{2}$'),
  version int not null default 1,
  supersedes_id uuid references public.tax_declarations(id),
  status text not null default 'submitted' check (status in ('submitted', 'validated', 'rejected', 'superseded')),
  rectificative boolean not null default false,
  late boolean not null default false,
  no_activity boolean not null default false,
  ca bigint not null check (ca >= 0),
  charges bigint not null check (charges >= 0),
  masse bigint not null check (masse >= 0),
  nb_salaries int not null default 0,
  resultat bigint not null,
  impot_brut bigint not null,
  impot bigint not null,
  cotisations_brutes bigint not null,
  cotisations bigint not null,
  maj_pct numeric not null default 0,
  majoration bigint not null default 0,
  credit bigint not null default 0,
  total bigint not null,
  taux_is numeric, taux_cot numeric,
  detail jsonb not null,
  salaries jsonb not null default '[]'::jsonb,
  exoneration jsonb,
  office jsonb,
  rule_version_id uuid references public.tax_rule_versions(id),
  declarant_name text not null,
  note text,
  submitted_by uuid references public.profiles(id),
  submitted_at timestamptz not null default now(),
  deadline timestamptz not null,
  reviewed_by uuid references public.profiles(id),
  reviewed_at timestamptz,
  review_note text,
  legacy jsonb,
  created_at timestamptz not null default now()
);
-- Pas de doublon : une seule déclaration active par entreprise et période.
create unique index tax_declarations_active_uq on public.tax_declarations(company_id, period)
  where status in ('submitted', 'validated');
create index tax_declarations_company_idx on public.tax_declarations(company_id, period desc);

-- Une déclaration n'est jamais modifiée après dépôt sauf statut/relecture.
create or replace function private.protect_declaration()
returns trigger language plpgsql as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if (to_jsonb(new) - array['status', 'reviewed_by', 'reviewed_at', 'review_note'])
     is distinct from (to_jsonb(old) - array['status', 'reviewed_by', 'reviewed_at', 'review_note']) then
    raise exception 'Une déclaration déposée est immuable : utiliser une déclaration rectificative' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tax_declarations_protect before update on public.tax_declarations
  for each row execute function private.protect_declaration();
create trigger tax_declarations_nodelete before delete on public.tax_declarations
  for each row execute function private.forbid_delete();

-- -----------------------------------------------------------------------------
-- Bulletins d'imposition (instantanés versionnés), paiements, pénalités
-- -----------------------------------------------------------------------------
create table public.tax_assessments (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  company_id uuid not null references public.companies(id) on delete restrict,
  declaration_id uuid not null references public.tax_declarations(id) on delete restrict,
  version int not null default 1,
  supersedes_id uuid references public.tax_assessments(id),
  status text not null default 'a_payer' check (status in ('a_payer', 'payee', 'annulee', 'remplacee')),
  amount bigint not null,
  issued_at timestamptz not null default now(),
  due_at timestamptz not null,
  paid_at timestamptz,
  snapshot jsonb not null,
  pdf_path text,
  pdf_status text not null default 'pending' check (pdf_status in ('pending', 'generated', 'failed')),
  pdf_error text,
  issued_by uuid references public.profiles(id),
  legacy jsonb
);
create index tax_assessments_company_idx on public.tax_assessments(company_id, issued_at desc);
create unique index tax_assessments_current_uq on public.tax_assessments(declaration_id)
  where status in ('a_payer', 'payee');

create or replace function private.protect_assessment()
returns trigger language plpgsql as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  if (to_jsonb(new) - array['status', 'paid_at', 'pdf_path', 'pdf_status', 'pdf_error'])
     is distinct from (to_jsonb(old) - array['status', 'paid_at', 'pdf_path', 'pdf_status', 'pdf_error']) then
    raise exception 'Un bulletin émis est immuable : émettre une nouvelle version' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger tax_assessments_protect before update on public.tax_assessments
  for each row execute function private.protect_assessment();

create table public.company_penalties (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  declaration_id uuid references public.tax_declarations(id),
  kind text not null check (kind in ('retard', 'convocation', 'majoration', 'amende', 'autre')),
  amount bigint not null check (amount >= 0),
  reason text not null,
  status text not null default 'due' check (status in ('due', 'payee', 'annulee')),
  status_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  legacy jsonb
);

create table public.company_payments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  assessment_id uuid references public.tax_assessments(id),
  penalty_id uuid references public.company_penalties(id),
  amount bigint not null check (amount > 0),
  paid_at timestamptz not null default now(),
  method text,
  note text,
  recorded_by uuid references public.profiles(id),
  recorded_by_name text,
  idempotency_key text unique,
  created_at timestamptz not null default now(),
  check (num_nonnulls(assessment_id, penalty_id) <= 1)
);

-- -----------------------------------------------------------------------------
-- Sanctions, contrôles et litiges
-- -----------------------------------------------------------------------------
create table public.company_sanctions (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  company_id uuid not null references public.companies(id) on delete restrict,
  kind text not null check (kind in ('amende', 'fermeture', 'avertissement', 'controle', 'litige', 'autre')),
  reason text not null,
  decided_on date not null default current_date,
  authority text,
  amount bigint check (amount is null or amount >= 0),
  status text not null default 'active' check (status in ('active', 'contestee', 'levee', 'modifiee', 'cloturee')),
  starts_at timestamptz, ends_at timestamptz,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  legacy jsonb
);
create table public.company_sanction_events (
  id bigint generated always as identity primary key,
  sanction_id uuid not null references public.company_sanctions(id) on delete restrict,
  action text not null check (action in ('creation', 'contestation', 'decision', 'levee', 'modification', 'note')),
  from_status text, to_status text,
  note text,
  actor_id uuid references public.profiles(id),
  at timestamptz not null default now()
);

-- -----------------------------------------------------------------------------
-- File d'attente durable des notifications Discord (Edge Function `discord-dispatch`)
-- Le destinataire est résolu AU MOMENT DE L'ENVOI (dirigeant actuel).
-- -----------------------------------------------------------------------------
create table public.discord_outbox (
  id uuid primary key default gen_random_uuid(),
  event_type text not null,
  idempotency_key text not null unique,
  company_id uuid references public.companies(id),
  target text not null default 'company_leader' check (target in ('company_leader', 'channel')),
  -- Contenu MINIMAL, sans donnée financière (lien vers l'espace authentifié).
  message text not null,
  link text,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'dead')),
  attempts int not null default 0,
  max_attempts int not null default 8,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  recipient_discord_id text,
  discord_message_id text,
  last_error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index discord_outbox_due_idx on public.discord_outbox(status, next_attempt_at);

create or replace function private.enqueue_discord(
  p_event text, p_key text, p_company uuid, p_message text, p_link text default null)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link)
  values (p_event, p_key, p_company, p_message, p_link)
  on conflict (idempotency_key) do nothing;
end $$;

-- Notifie en interne le dirigeant actuel (s'il a un compte) — résolu à l'instant.
create or replace function private.notify_company(
  p_company uuid, p_category text, p_title text, p_link text, p_priority text default 'normal', p_dedupe text default null)
returns void language plpgsql security definer
set search_path = '' as $$
declare r record;
begin
  for r in select distinct p.id from public.company_access a
           join public.profiles p on p.discord_id = a.discord_id
           where a.company_id = p_company and not a.suspended and a.revoked_at is null
             and a.valid_from <= now() and (a.valid_until is null or a.valid_until > now())
  loop
    perform private.notify(r.id, p_category, p_title, null, p_link, p_priority, 'companies', p_company::text, p_dedupe);
  end loop;
end $$;

-- =============================================================================
-- RPC — entreprises et dirigeants
-- =============================================================================
create or replace function public.company_create(
  p_name text, p_activity text, p_leader_discord text, p_leader_name text,
  p_exemption_mode text default 'auto', p_activity_start text default null, p_reason text default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('companies.manage');
  insert into public.companies(name, activity, exemption_mode, activity_start_period)
  values (trim(p_name), p_activity, coalesce(p_exemption_mode, 'auto'), p_activity_start)
  returning id into v_id;
  if p_leader_discord is not null then
    perform public.company_set_leader(v_id, p_leader_discord, p_leader_name, coalesce(p_reason, 'Création de l''entreprise'));
  end if;
  perform private.audit('company_create', 'companies', v_id::text, null,
    jsonb_build_object('name', p_name, 'activity', p_activity), 'entreprises', p_reason);
  return v_id;
end $$;

create or replace function public.company_update(
  p_company uuid, p_name text, p_activity text, p_aliases text[], p_exemption_mode text,
  p_activity_start text, p_active boolean, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_before jsonb;
begin
  perform private.require_perm('companies.manage');
  select to_jsonb(c) into v_before from public.companies c where id = p_company for update;
  if v_before is null then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  update public.companies set name = trim(p_name), activity = p_activity, aliases = coalesce(p_aliases, '{}'),
    exemption_mode = p_exemption_mode, activity_start_period = p_activity_start, active = p_active
  where id = p_company;
  perform private.audit('company_update', 'companies', p_company::text, v_before,
    (select to_jsonb(c) from public.companies c where id = p_company), 'entreprises', p_reason);
end $$;

-- Changement de dirigeant : clôt le mandat et l'accès de l'ancien, ouvre ceux
-- du nouveau. Aucune donnée de l'entreprise n'est touchée.
create or replace function public.company_set_leader(
  p_company uuid, p_discord text, p_rp_name text, p_reason text, p_start timestamptz default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_old public.company_leaders; v_new uuid; v_at timestamptz := coalesce(p_start, now());
begin
  perform private.require_perm('companies.manage');
  if p_discord !~ '^[0-9]{5,25}$' then
    raise exception 'Identifiant Discord invalide (identifiant numérique attendu, pas un pseudonyme)' using errcode = '22023';
  end if;
  if coalesce(trim(p_rp_name), '') = '' then raise exception 'Nom RP obligatoire' using errcode = '22023'; end if;
  perform 1 from public.companies where id = p_company for update;
  if not found then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;

  select * into v_old from public.company_leaders where company_id = p_company and ended_at is null;
  if v_old.id is not null then
    if v_old.discord_id = p_discord then
      raise exception 'Cette personne est déjà le dirigeant actuel' using errcode = '22023';
    end if;
    update public.company_leaders set ended_at = v_at, end_reason = p_reason where id = v_old.id;
    update public.company_access set valid_until = v_at
      where company_id = p_company and leader_id = v_old.id and (valid_until is null or valid_until > v_at);
  end if;

  insert into public.company_leaders(company_id, discord_id, rp_name, started_at, reason, changed_by)
  values (p_company, p_discord, trim(p_rp_name), v_at, p_reason, auth.uid()) returning id into v_new;
  insert into public.company_access(company_id, discord_id, role, leader_id, valid_from, reason, granted_by)
  values (p_company, p_discord, 'dirigeant', v_new, v_at, p_reason, auth.uid());

  perform private.audit('company_leader_change', 'companies', p_company::text,
    case when v_old.id is not null then jsonb_build_object('discord_id', v_old.discord_id, 'rp_name', v_old.rp_name) end,
    jsonb_build_object('discord_id', p_discord, 'rp_name', p_rp_name), 'entreprises', p_reason);
  return v_new;
end $$;

create or replace function public.company_grant_access(
  p_company uuid, p_discord text, p_valid_until timestamptz, p_reason text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_perm('companies.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if p_discord !~ '^[0-9]{5,25}$' then raise exception 'Identifiant Discord invalide' using errcode = '22023'; end if;
  insert into public.company_access(company_id, discord_id, role, valid_until, reason, granted_by)
  values (p_company, p_discord, 'acces_exceptionnel', p_valid_until, p_reason, auth.uid()) returning id into v_id;
  perform private.audit('company_access_grant', 'company_access', v_id::text, null,
    jsonb_build_object('company_id', p_company, 'discord_id', p_discord, 'valid_until', p_valid_until), 'entreprises', p_reason);
  return v_id;
end $$;

create or replace function public.company_revoke_access(p_access uuid, p_reason text, p_suspend_only boolean default false)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_perm('companies.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if p_suspend_only then
    update public.company_access set suspended = true, revoke_reason = p_reason where id = p_access;
  else
    update public.company_access set revoked_at = now(), revoked_by = auth.uid(), revoke_reason = p_reason
    where id = p_access and revoked_at is null;
  end if;
  if not found then raise exception 'Accès introuvable ou déjà révoqué' using errcode = 'P0002'; end if;
  perform private.audit(case when p_suspend_only then 'company_access_suspend' else 'company_access_revoke' end,
    'company_access', p_access::text, null, null, 'entreprises', p_reason);
end $$;

create or replace function public.company_restore_access(p_access uuid, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_perm('companies.manage');
  update public.company_access set suspended = false where id = p_access and revoked_at is null;
  if not found then raise exception 'Accès introuvable ou révoqué' using errcode = 'P0002'; end if;
  perform private.audit('company_access_restore', 'company_access', p_access::text, null, null, 'entreprises', p_reason);
end $$;

-- Salariés (dirigeant de l'entreprise ou agent habilité)
create or replace function public.company_employee_upsert(
  p_company uuid, p_id uuid, p_name text, p_discord text, p_position text, p_hired date)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid; v_before jsonb;
begin
  if not (private.has_perm('companies.manage') or private.has_company_access(p_company)) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  if p_id is null then
    insert into public.company_employees(company_id, full_name, discord_id, position, hired_at, created_by)
    values (p_company, trim(p_name), nullif(p_discord, ''), p_position, p_hired, auth.uid()) returning id into v_id;
  else
    select to_jsonb(e) into v_before from public.company_employees e where id = p_id and company_id = p_company;
    if v_before is null then raise exception 'Salarié introuvable' using errcode = 'P0002'; end if;
    update public.company_employees set full_name = trim(p_name), discord_id = nullif(p_discord, ''),
      position = p_position, hired_at = p_hired where id = p_id returning id into v_id;
  end if;
  perform private.audit(case when p_id is null then 'employee_create' else 'employee_update' end,
    'company_employees', v_id::text, v_before, jsonb_build_object('name', p_name, 'position', p_position), 'entreprises');
  return v_id;
end $$;

create or replace function public.company_employee_leave(p_employee uuid, p_left date, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
declare v_company uuid;
begin
  select company_id into v_company from public.company_employees where id = p_employee and left_at is null;
  if v_company is null then raise exception 'Salarié introuvable ou déjà sorti' using errcode = 'P0002'; end if;
  if not (private.has_perm('companies.manage') or private.has_company_access(v_company)) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  update public.company_employees set left_at = coalesce(p_left, current_date), left_reason = p_reason where id = p_employee;
  perform private.audit('employee_leave', 'company_employees', p_employee::text, null,
    jsonb_build_object('left_at', p_left, 'reason', p_reason), 'entreprises', p_reason);
end $$;

create or replace function public.company_grant_exemption(
  p_company uuid, p_start text, p_periods int, p_reason text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid; v_p jsonb := (private.current_tax_rules()).params;
begin
  perform private.require_perm('finance.declarations');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  insert into public.company_exemption_windows(company_id, start_period, periods, degressive, rate_is, rate_cot, source, reason, created_by)
  values (p_company, p_start, coalesce(p_periods, (v_p ->> 'exoPeriodes')::int), (v_p ->> 'exoDegressif')::boolean,
          (v_p ->> 'exoIS')::numeric, (v_p ->> 'exoCot')::numeric, 'accordee', p_reason, auth.uid())
  returning id into v_id;
  perform private.audit('exemption_grant', 'company_exemption_windows', v_id::text, null,
    jsonb_build_object('company_id', p_company, 'start', p_start, 'periods', p_periods), 'fiscalite', p_reason);
  return v_id;
end $$;

-- =============================================================================
-- RPC — déclarations
-- =============================================================================
-- Période ouverte au dépôt : la semaine précédente (et les semaines plus
-- anciennes non déclarées, en retard).
create or replace function public.declaration_period_info(p_at timestamptz default now())
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_p jsonb := (private.current_tax_rules()).params; v_period text;
begin
  perform private.require_approved_or_company();
  v_period := private.period_add(private.period_of(p_at), -1);
  return jsonb_build_object('period', v_period,
    'start', private.period_monday(v_period),
    'end', private.period_monday(v_period) + 6,
    'deadline', private.period_deadline(v_period, (v_p ->> 'delaiJours')::int),
    'open', p_at < private.period_deadline(v_period, (v_p ->> 'delaiJours')::int),
    'firstPeriod', v_p ->> 'debutSuivi',
    'timezone', 'Europe/Paris');
end $$;

create or replace function private.require_approved_or_company()
returns void language plpgsql stable security definer
set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentification requise' using errcode = '28000'; end if;
  if not (private.is_approved() or exists (select 1 from public.my_companies())) then
    raise exception 'Accès refusé' using errcode = '42501';
  end if;
end $$;

create or replace function private.prepare_declaration(
  p_company uuid, p_period text, p_ca bigint, p_charges bigint, p_salaries jsonb, p_open_exo boolean)
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  r public.tax_rule_versions := private.current_tax_rules();
  v_deadline timestamptz; v_late boolean; v_exo jsonb; v_calc jsonb; v_clean jsonb;
begin
  if r.id is null then raise exception 'Aucune règle fiscale configurée' using errcode = '55000'; end if;
  if p_period < coalesce(r.params ->> 'debutSuivi', '0000-S00') then
    raise exception 'Période antérieure au début du suivi fiscal (%)', r.params ->> 'debutSuivi' using errcode = '22023';
  end if;
  if now() < (private.period_monday(p_period) + 7)::timestamp at time zone 'Europe/Paris' then
    raise exception 'La période % n''est pas encore close', p_period using errcode = '22023';
  end if;
  -- Normalisation et validation des salariés
  select coalesce(jsonb_agg(jsonb_build_object('nom', trim(x ->> 'nom'), 'salaire', (x ->> 'salaire')::bigint,
           'employee_id', x ->> 'employee_id')), '[]'::jsonb)
    into v_clean from jsonb_array_elements(coalesce(p_salaries, '[]')) x;
  if exists (select 1 from jsonb_array_elements(v_clean) x where coalesce(x ->> 'nom', '') = '') then
    raise exception 'Chaque salarié doit avoir un nom' using errcode = '22023';
  end if;
  v_deadline := private.period_deadline(p_period, (r.params ->> 'delaiJours')::int);
  v_late := now() >= v_deadline;
  v_exo := private.exemption_for(p_company, p_period, r.params, p_open_exo);
  v_calc := private.compute_declaration(r.params, p_ca, p_charges, v_clean, v_exo,
              case when v_late then (r.params ->> 'majoration')::numeric else 0 end);
  return v_calc || jsonb_build_object('late', v_late, 'deadline', v_deadline, 'ruleVersionId', r.id,
    'ruleVersion', r.version, 'period', p_period, 'salariesInput', v_clean);
end $$;

-- Aperçu exact (même fonction que l'enregistrement), sans écriture.
create or replace function public.declaration_preview(
  p_company uuid, p_period text, p_ca bigint, p_charges bigint, p_salaries jsonb)
returns jsonb language plpgsql security definer
set search_path = '' as $$
begin
  if not private.can_declare(p_company) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return private.prepare_declaration(p_company, p_period, p_ca, p_charges, p_salaries, false);
end $$;

create or replace function public.declaration_submit(
  p_company uuid, p_period text, p_ca bigint, p_charges bigint, p_salaries jsonb,
  p_declarant text, p_note text default null, p_no_activity boolean default false,
  p_rectifies uuid default null)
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
    submitted_by, deadline)
  values (private.new_ref('DF'), p_company, p_period, v_version, v_prev.id, v_prev.id is not null,
    (v_calc ->> 'late')::boolean, coalesce(p_no_activity, false),
    p_ca, p_charges, (v_calc ->> 'masse')::bigint, (v_calc ->> 'nbSalaries')::int, (v_calc ->> 'resultat')::bigint,
    (v_calc ->> 'impotBrut')::bigint, (v_calc ->> 'impot')::bigint, (v_calc ->> 'cotisationsBrutes')::bigint,
    (v_calc ->> 'cotisations')::bigint, (v_calc ->> 'majPct')::numeric, (v_calc ->> 'majoration')::bigint,
    (v_calc ->> 'credit')::bigint, (v_calc ->> 'total')::bigint, (v_calc ->> 'tauxIS')::numeric,
    (v_calc ->> 'tauxCot')::numeric, v_calc -> 'detail', v_calc -> 'salariesInput', nullif(v_calc -> 'exoneration', 'null'::jsonb),
    (v_calc ->> 'ruleVersionId')::uuid, trim(p_declarant), p_note, auth.uid(), (v_calc ->> 'deadline')::timestamptz)
  returning id into v_id;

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

-- Validation : émet le bulletin d'imposition (instantané) ; rejet : motif.
create or replace function public.declaration_review(p_declaration uuid, p_accept boolean, p_note text default null)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare
  d public.tax_declarations; v_rules jsonb; v_assessment uuid; v_company public.companies; v_due timestamptz;
begin
  perform private.require_perm('finance.declarations');
  select * into d from public.tax_declarations where id = p_declaration for update;
  if d.id is null then raise exception 'Déclaration introuvable' using errcode = 'P0002'; end if;
  if d.status <> 'submitted' then raise exception 'Déclaration déjà traitée' using errcode = '22023'; end if;
  select * into v_company from public.companies where id = d.company_id;

  if not p_accept then
    if coalesce(trim(p_note), '') = '' then raise exception 'Motif de rejet obligatoire' using errcode = '22023'; end if;
    update public.tax_declarations set status = 'rejected', reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note
    where id = d.id;
    perform private.audit('declaration_reject', 'tax_declarations', d.id::text, null, null, 'fiscalite', p_note);
    perform private.notify_company(d.company_id, 'fiscalite', 'Déclaration ' || d.period || ' rejetée',
      '/entreprise/' || d.company_id || '/declarations', 'high', 'decl-reject-' || d.id);
    perform private.enqueue_discord('declaration_rejetee', 'decl-reject-' || d.id, d.company_id,
      'La déclaration ' || d.period || ' de ' || v_company.name || ' a été rejetée. Une nouvelle déclaration est attendue.',
      '/entreprise/' || d.company_id);
    return null;
  end if;

  select params into v_rules from public.tax_rule_versions where id = d.rule_version_id;
  v_due := now() + make_interval(days => coalesce((v_rules ->> 'delaiPaiementJours')::int, 0));
  update public.tax_declarations set status = 'validated', reviewed_by = auth.uid(), reviewed_at = now(), review_note = p_note
  where id = d.id;
  insert into public.tax_assessments(ref, company_id, declaration_id, version, supersedes_id, amount, due_at, snapshot, issued_by,
    status, paid_at)
  values (private.new_ref('BI'), d.company_id, d.id,
    1 + coalesce((select max(a.version) from public.tax_assessments a join public.tax_declarations x on x.id = a.declaration_id
                  where x.company_id = d.company_id and x.period = d.period), 0),
    (select a.id from public.tax_assessments a where a.declaration_id = d.supersedes_id order by version desc limit 1),
    d.total, v_due,
    jsonb_build_object('company', jsonb_build_object('id', v_company.id, 'code', v_company.code, 'name', v_company.name),
      'declaration', to_jsonb(d) - 'legacy', 'rules', v_rules, 'issuedAt', now()),
    auth.uid(),
    case when d.total <= 0 then 'payee' else 'a_payer' end,
    case when d.total <= 0 then now() end)
  returning id into v_assessment;

  perform private.audit('assessment_issue', 'tax_assessments', v_assessment::text, null,
    jsonb_build_object('declaration', d.id, 'amount', d.total), 'fiscalite', p_note);
  perform private.notify_company(d.company_id, 'fiscalite', 'Bulletin d''imposition ' || d.period || ' disponible',
    '/entreprise/' || d.company_id || '/bulletins', 'high', 'assessment-' || v_assessment);
  perform private.enqueue_discord('bulletin_emis', 'assessment-' || v_assessment, d.company_id,
    'Le bulletin d''imposition de la période ' || d.period || ' de ' || v_company.name
    || ' est disponible dans votre espace entreprise.', '/entreprise/' || d.company_id);
  return v_assessment;
end $$;

create or replace function public.payment_record(
  p_company uuid, p_assessment uuid, p_penalty uuid, p_amount bigint, p_method text, p_note text, p_idempotency text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid; v_due bigint; v_paid bigint; v_name text;
begin
  perform private.require_perm('finance.payments');
  if p_amount is null or p_amount <= 0 then raise exception 'Montant invalide' using errcode = '22023'; end if;
  select id into v_id from public.company_payments where idempotency_key = p_idempotency;
  if v_id is not null then return v_id; end if;  -- double soumission
  select rp_name into v_name from public.profiles where id = auth.uid();

  if p_assessment is not null then
    select amount into v_due from public.tax_assessments
      where id = p_assessment and company_id = p_company and status = 'a_payer' for update;
    if v_due is null then raise exception 'Bulletin introuvable ou non payable' using errcode = 'P0002'; end if;
  elsif p_penalty is not null then
    select amount into v_due from public.company_penalties
      where id = p_penalty and company_id = p_company and status = 'due' for update;
    if v_due is null then raise exception 'Pénalité introuvable ou non due' using errcode = 'P0002'; end if;
  end if;

  insert into public.company_payments(company_id, assessment_id, penalty_id, amount, method, note, recorded_by,
    recorded_by_name, idempotency_key)
  values (p_company, p_assessment, p_penalty, p_amount, p_method, p_note, auth.uid(), v_name, p_idempotency)
  returning id into v_id;

  if p_assessment is not null then
    select coalesce(sum(amount), 0) into v_paid from public.company_payments where assessment_id = p_assessment;
    if v_paid >= v_due then update public.tax_assessments set status = 'payee', paid_at = now() where id = p_assessment; end if;
  elsif p_penalty is not null then
    select coalesce(sum(amount), 0) into v_paid from public.company_payments where penalty_id = p_penalty;
    if v_paid >= v_due then update public.company_penalties set status = 'payee', paid_at = now() where id = p_penalty; end if;
  end if;

  perform private.audit('payment_record', 'company_payments', v_id::text, null,
    jsonb_build_object('company', p_company, 'amount', p_amount, 'assessment', p_assessment, 'penalty', p_penalty), 'fiscalite');
  perform private.enqueue_discord('paiement_confirme', 'payment-' || v_id, p_company,
    'Un paiement a été enregistré pour votre entreprise. Détail dans votre espace entreprise.', '/entreprise/' || p_company);
  return v_id;
end $$;

create or replace function public.penalty_create(
  p_company uuid, p_declaration uuid, p_kind text, p_amount bigint, p_reason text)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  perform private.require_perm('finance.payments');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  insert into public.company_penalties(company_id, declaration_id, kind, amount, reason, created_by)
  values (p_company, p_declaration, p_kind, p_amount, p_reason, auth.uid()) returning id into v_id;
  select name into v_name from public.companies where id = p_company;
  perform private.audit('penalty_create', 'company_penalties', v_id::text, null,
    jsonb_build_object('amount', p_amount, 'kind', p_kind), 'fiscalite', p_reason);
  perform private.enqueue_discord('penalite', 'penalty-' || v_id, p_company,
    'Une pénalité a été enregistrée pour ' || v_name || '. Consultez votre espace entreprise.', '/entreprise/' || p_company);
  return v_id;
end $$;

create or replace function public.penalty_cancel(p_penalty uuid, p_reason text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_perm('finance.payments');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.company_penalties set status = 'annulee', status_reason = p_reason where id = p_penalty and status = 'due';
  if not found then raise exception 'Pénalité introuvable ou non due' using errcode = 'P0002'; end if;
  perform private.audit('penalty_cancel', 'company_penalties', p_penalty::text, null, null, 'fiscalite', p_reason);
end $$;

create or replace function public.sanction_create(
  p_company uuid, p_kind text, p_reason text, p_decided date, p_authority text, p_amount bigint,
  p_starts timestamptz, p_ends timestamptz)
returns uuid language plpgsql security definer
set search_path = '' as $$
declare v_id uuid; v_name text;
begin
  perform private.require_perm('companies.sanctions');
  insert into public.company_sanctions(ref, company_id, kind, reason, decided_on, authority, amount, starts_at, ends_at, created_by)
  values (private.new_ref('SE'), p_company, p_kind, p_reason, coalesce(p_decided, current_date), p_authority, p_amount,
          p_starts, p_ends, auth.uid()) returning id into v_id;
  insert into public.company_sanction_events(sanction_id, action, to_status, note, actor_id)
  values (v_id, 'creation', 'active', p_reason, auth.uid());
  select name into v_name from public.companies where id = p_company;
  perform private.audit('sanction_create', 'company_sanctions', v_id::text, null,
    jsonb_build_object('kind', p_kind, 'amount', p_amount), 'entreprises', p_reason);
  perform private.enqueue_discord(case when p_kind = 'fermeture' then 'fermeture' else 'sanction' end,
    'sanction-' || v_id, p_company,
    case when p_kind = 'fermeture' then 'Une fermeture administrative a été prononcée à l''encontre de ' || v_name || '.'
         else 'Une décision administrative concernant ' || v_name || ' a été enregistrée.' end
    || ' Consultez votre espace entreprise.', '/entreprise/' || p_company);
  return v_id;
end $$;

create or replace function public.sanction_transition(p_sanction uuid, p_action text, p_to_status text, p_note text)
returns void language plpgsql security definer
set search_path = '' as $$
declare s public.company_sanctions;
begin
  perform private.require_perm('companies.sanctions');
  if coalesce(trim(p_note), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into s from public.company_sanctions where id = p_sanction for update;
  if s.id is null then raise exception 'Sanction introuvable' using errcode = 'P0002'; end if;
  update public.company_sanctions set status = coalesce(p_to_status, status) where id = p_sanction;
  insert into public.company_sanction_events(sanction_id, action, from_status, to_status, note, actor_id)
  values (p_sanction, p_action, s.status, coalesce(p_to_status, s.status), p_note, auth.uid());
  perform private.audit('sanction_' || p_action, 'company_sanctions', p_sanction::text,
    jsonb_build_object('status', s.status), jsonb_build_object('status', p_to_status), 'entreprises', p_note);
  if p_action = 'levee' and s.kind = 'fermeture' then
    perform private.enqueue_discord('levee_fermeture', 'sanction-lift-' || p_sanction || '-' || extract(epoch from now())::bigint,
      s.company_id, 'La fermeture administrative de votre entreprise a été levée.', '/entreprise/' || s.company_id);
  end if;
end $$;

create or replace function public.tax_rules_publish(p_params jsonb, p_reason text)
returns int language plpgsql security definer
set search_path = '' as $$
declare v int;
begin
  perform private.require_perm('finance.rules');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  -- Contrôle de cohérence des barèmes : tranches croissantes, dernière ouverte.
  if exists (select 1 from (select nullif(e ->> 'jusqua', '')::numeric j, lag(nullif(e ->> 'jusqua', '')::numeric) over () pj
             from jsonb_array_elements(p_params -> 'baremeIS') e) q where j <= pj) then
    raise exception 'Barème IS non croissant' using errcode = '22023';
  end if;
  select coalesce(max(version), 0) + 1 into v from public.tax_rule_versions;
  insert into public.tax_rule_versions(version, params, reason, created_by) values (v, p_params, p_reason, auth.uid());
  perform private.audit('tax_rules_publish', 'tax_rule_versions', v::text,
    (private.current_tax_rules()).params, p_params, 'fiscalite', p_reason);
  return v;
end $$;

-- =============================================================================
-- RLS
-- =============================================================================
alter table public.tax_rule_versions enable row level security;
alter table public.companies enable row level security;
alter table public.company_leaders enable row level security;
alter table public.company_access enable row level security;
alter table public.company_employees enable row level security;
alter table public.company_exemption_windows enable row level security;
alter table public.tax_declarations enable row level security;
alter table public.tax_assessments enable row level security;
alter table public.company_penalties enable row level security;
alter table public.company_payments enable row level security;
alter table public.company_sanctions enable row level security;
alter table public.company_sanction_events enable row level security;
alter table public.discord_outbox enable row level security;

revoke all on public.tax_rule_versions, public.companies, public.company_leaders, public.company_access,
  public.company_employees, public.company_exemption_windows, public.tax_declarations, public.tax_assessments,
  public.company_penalties, public.company_payments, public.company_sanctions, public.company_sanction_events,
  public.discord_outbox from anon, authenticated;
revoke all on sequence public.company_code_seq from anon, authenticated;
grant select on public.tax_rule_versions, public.companies, public.company_leaders, public.company_access,
  public.company_employees, public.company_exemption_windows, public.tax_declarations, public.tax_assessments,
  public.company_penalties, public.company_payments, public.company_sanctions, public.company_sanction_events,
  public.discord_outbox to authenticated;

create policy tax_rules_read on public.tax_rule_versions for select to authenticated
  using (private.has_any_perm(array['finance.read', 'finance.rules', 'finance.declarations']));
create policy companies_read on public.companies for select to authenticated using (private.can_read_company(id));
create policy leaders_read on public.company_leaders for select to authenticated using (private.can_read_company(company_id));
create policy access_read_staff on public.company_access for select to authenticated
  using (private.has_perm('companies.manage'));
create policy access_read_self on public.company_access for select to authenticated
  using (discord_id = (select discord_id from public.profiles where id = auth.uid()));
create policy employees_read on public.company_employees for select to authenticated using (private.can_read_company(company_id));
create policy exo_read on public.company_exemption_windows for select to authenticated using (private.can_read_company(company_id));
create policy decl_read on public.tax_declarations for select to authenticated using (private.can_read_company(company_id));
create policy assess_read on public.tax_assessments for select to authenticated using (private.can_read_company(company_id));
create policy penalties_read on public.company_penalties for select to authenticated using (private.can_read_company(company_id));
create policy payments_read on public.company_payments for select to authenticated using (private.can_read_company(company_id));
create policy sanctions_read on public.company_sanctions for select to authenticated using (private.can_read_company(company_id));
create policy sanction_events_read on public.company_sanction_events for select to authenticated
  using (exists (select 1 from public.company_sanctions s where s.id = sanction_id and private.can_read_company(s.company_id)));
create policy outbox_read on public.discord_outbox for select to authenticated using (private.has_perm('discord.manage'));

grant execute on function
  public.my_companies(),
  public.company_create(text, text, text, text, text, text, text),
  public.company_update(uuid, text, text, text[], text, text, boolean, text),
  public.company_set_leader(uuid, text, text, text, timestamptz),
  public.company_grant_access(uuid, text, timestamptz, text),
  public.company_revoke_access(uuid, text, boolean),
  public.company_restore_access(uuid, text),
  public.company_employee_upsert(uuid, uuid, text, text, text, date),
  public.company_employee_leave(uuid, date, text),
  public.company_grant_exemption(uuid, text, int, text),
  public.declaration_period_info(timestamptz),
  public.declaration_preview(uuid, text, bigint, bigint, jsonb),
  public.declaration_submit(uuid, text, bigint, bigint, jsonb, text, text, boolean, uuid),
  public.declaration_review(uuid, boolean, text),
  public.payment_record(uuid, uuid, uuid, bigint, text, text, text),
  public.penalty_create(uuid, uuid, text, bigint, text),
  public.penalty_cancel(uuid, text),
  public.sanction_create(uuid, text, text, date, text, bigint, timestamptz, timestamptz),
  public.sanction_transition(uuid, text, text, text),
  public.tax_rules_publish(jsonb, text)
to authenticated;

-- Temps réel : déclarations et bulletins (filtrés par RLS côté Realtime).
alter publication supabase_realtime add table public.tax_declarations, public.tax_assessments, public.notifications;
