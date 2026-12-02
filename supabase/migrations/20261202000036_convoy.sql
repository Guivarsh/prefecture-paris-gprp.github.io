-- =============================================================================
-- Convoyage de fonds
-- Des entreprises désignées « convoyeurs de fonds » collectent les impôts (ou
-- remettent les sommes dues) auprès des entreprises :
--   1. bulletin d'imposition émis → ordre de collecte pour le convoyeur ;
--   2. le convoyeur publie des plages horaires ; l'entreprise prend rendez-vous ;
--   3. le convoyeur valide (ou non) le passage, avec ses observations ;
--   4. « Valider la collecte » : le convoyeur fixe la date et l'heure du dépôt à
--      la Préfecture, qui est notifiée ; à la réception, les paiements sont
--      enregistrés sur les bulletins.
-- =============================================================================

insert into public.permissions(code, category, label, sensitive) values
  ('convoy.manage', 'Finances publiques', 'Gérer le convoyage de fonds : désigner les convoyeurs, suivre les collectes, réceptionner les dépôts', true)
on conflict (code) do nothing;

alter table public.companies
  add column convoyeur boolean not null default false,
  add column convoyeur_since timestamptz,
  add column convoyeur_id uuid references public.companies(id);

create table public.convoy_slots (
  id uuid primary key default gen_random_uuid(),
  convoy_id uuid not null references public.companies(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  step_minutes int not null default 15 check (step_minutes between 5 and 240),
  note text check (length(note) <= 300),
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '24 hours')
);
create index convoy_slots_convoy_idx on public.convoy_slots(convoy_id, starts_at);

create table public.convoy_deposits (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  convoy_id uuid not null references public.companies(id),
  scheduled_at timestamptz not null,
  collected bigint not null default 0,
  given bigint not null default 0,
  net bigint not null default 0,
  orders_count int not null default 0,
  status text not null default 'prevu' check (status in ('prevu', 'recu', 'ecart')),
  note text,
  declared_by uuid references public.profiles(id),
  declared_by_name text,
  created_at timestamptz not null default now(),
  received_at timestamptz,
  received_amount bigint,
  received_note text,
  received_by uuid references public.profiles(id),
  received_by_name text
);

create table public.convoy_orders (
  id uuid primary key default gen_random_uuid(),
  ref text not null unique,
  convoy_id uuid not null references public.companies(id),
  company_id uuid not null references public.companies(id),
  assessment_id uuid unique references public.tax_assessments(id),
  direction text not null check (direction in ('recuperer', 'remettre')),
  amount bigint not null check (amount > 0),
  label text not null check (length(label) between 1 and 300),
  status text not null default 'a_planifier' check (status in ('a_planifier', 'planifie', 'effectue', 'annule')),
  slot_id uuid references public.convoy_slots(id),
  appointment_at timestamptz,
  place text,
  appointment_note text,
  booked_by_name text,
  passage_at timestamptz,
  passage_amount bigint check (passage_amount >= 0),
  observations text,
  passage_by_name text,
  deposit_id uuid references public.convoy_deposits(id),
  cancel_reason text,
  created_by_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index convoy_orders_convoy_idx on public.convoy_orders(convoy_id, status);
create index convoy_orders_company_idx on public.convoy_orders(company_id, status);
-- Un horaire de rendez-vous ne peut être pris qu'une fois.
create unique index convoy_orders_slot_time on public.convoy_orders(slot_id, appointment_at) where status = 'planifie';
create trigger convoy_orders_touch before update on public.convoy_orders for each row execute function private.touch_updated_at();

create table public.convoy_order_events (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.convoy_orders(id),
  action text not null,
  note text,
  by_name text,
  at timestamptz not null default now()
);
create index convoy_order_events_order_idx on public.convoy_order_events(order_id, at);

-- Lecture directe réservée à la Préfecture ; convoyeurs et entreprises passent par les fonctions ci-dessous.
alter table public.convoy_slots enable row level security;
alter table public.convoy_deposits enable row level security;
alter table public.convoy_orders enable row level security;
alter table public.convoy_order_events enable row level security;
create policy convoy_slots_read on public.convoy_slots for select to authenticated using (private.has_any_perm(array['convoy.manage', 'finance.read']));
create policy convoy_deposits_read on public.convoy_deposits for select to authenticated using (private.has_any_perm(array['convoy.manage', 'finance.read']));
create policy convoy_orders_read on public.convoy_orders for select to authenticated using (private.has_any_perm(array['convoy.manage', 'finance.read']));
create policy convoy_order_events_read on public.convoy_order_events for select to authenticated using (private.has_any_perm(array['convoy.manage', 'finance.read']));
grant select on public.convoy_slots, public.convoy_deposits, public.convoy_orders, public.convoy_order_events to authenticated;

-- -----------------------------------------------------------------------------
-- Outils internes
-- -----------------------------------------------------------------------------
create or replace function private.convoy_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_any_perm(array['convoy.manage', 'finance.read'])
$$;

-- Membre (dirigeant ou déclarant) d'une entreprise désignée convoyeur.
create or replace function private.convoy_member(p_convoy uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select private.has_company_access(p_convoy)
    and exists (select 1 from public.companies where id = p_convoy and convoyeur and active)
$$;

-- Convoyeur chargé d'une entreprise : son convoyeur attitré, sinon le premier désigné.
create or replace function private.convoy_route(p_company uuid) returns uuid language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select v.id from public.companies c join public.companies v on v.id = c.convoyeur_id
      where c.id = p_company and v.convoyeur and v.active),
    (select id from public.companies where convoyeur and active order by convoyeur_since nulls last, created_at limit 1))
$$;

create or replace function private.convoy_fmt(p_at timestamptz) returns text language sql stable set search_path = '' as $$
  select to_char(p_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
$$;

create or replace function private.convoy_log(p_order uuid, p_action text, p_note text default null) returns void
language sql security definer set search_path = '' as $$
  insert into public.convoy_order_events(order_id, action, note, by_name) values (p_order, p_action, p_note, private.actor_name())
$$;

create or replace function private.convoy_order_new(p_company uuid, p_convoy uuid, p_direction text, p_amount bigint, p_label text, p_assessment uuid)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text := private.new_ref('COL'); v_name text;
begin
  insert into public.convoy_orders(ref, convoy_id, company_id, assessment_id, direction, amount, label, created_by_name)
  values (v_ref, p_convoy, p_company, p_assessment, p_direction, p_amount, p_label, private.actor_name())
  returning id into v_id;
  perform private.convoy_log(v_id, 'Ordre de collecte créé', p_label);
  select name into v_name from public.companies where id = p_company;
  perform private.notify_company(p_convoy, 'fiscalite',
    'Collecte à effectuer : ' || v_name || ' — ' || private.euro(p_amount) || case when p_direction = 'recuperer' then ' à récupérer' else ' à remettre' end,
    '/convoyage/' || p_convoy, 'normal', 'convoy-new-' || v_id);
  perform private.notify_company(p_company, 'fiscalite',
    'Collecte de fonds : prenez rendez-vous avec le convoyeur (' || private.euro(p_amount) || case when p_direction = 'recuperer' then ' à verser)' else ' à recevoir)' end,
    '/entreprise/' || p_company || '?onglet=collecte', 'high', 'convoy-book-' || v_id);
  return v_id;
end $$;

-- Remet un ordre en attente de rendez-vous.
create or replace function private.convoy_unschedule(p_order uuid) returns void language sql security definer set search_path = '' as $$
  update public.convoy_orders set status = 'a_planifier', slot_id = null, appointment_at = null, appointment_note = null, booked_by_name = null
  where id = p_order
$$;

-- -----------------------------------------------------------------------------
-- Bulletin d'imposition émis → ordre de collecte ; payé / remplacé / annulé → ordre annulé
-- -----------------------------------------------------------------------------
create or replace function private.ev_assessment_convoy() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_convoy uuid; o record; v_reason text;
begin
  if tg_op = 'INSERT' then
    if new.issued_at < now() - interval '7 days' then return new; end if;  -- historique importé
    v_convoy := private.convoy_route(new.company_id);
    if v_convoy is null then return new; end if;
    if new.amount > 0 and new.status = 'a_payer' then
      perform private.convoy_order_new(new.company_id, v_convoy, 'recuperer', new.amount, 'Bulletin d''imposition ' || new.ref, new.id);
    elsif new.amount < 0 then
      perform private.convoy_order_new(new.company_id, v_convoy, 'remettre', -new.amount, 'Trop-perçu du bulletin ' || new.ref, new.id);
    end if;
  elsif new.status is distinct from old.status and new.status in ('payee', 'annulee', 'remplacee') then
    v_reason := case new.status when 'payee' then 'Bulletin payé directement aux Finances publiques'
                                when 'remplacee' then 'Bulletin remplacé (déclaration rectificative)' else 'Bulletin annulé' end;
    for o in select * from public.convoy_orders where assessment_id = new.id and direction = 'recuperer' and status in ('a_planifier', 'planifie') loop
      update public.convoy_orders set status = 'annule', cancel_reason = v_reason where id = o.id;
      perform private.convoy_log(o.id, 'Ordre annulé', v_reason);
      perform private.notify_company(o.convoy_id, 'fiscalite', 'Collecte annulée : ' || o.ref || ' — ' || v_reason, '/convoyage/' || o.convoy_id, 'normal', 'convoy-cancel-' || o.id);
    end loop;
  end if;
  return new;
end $$;
create trigger ev_assessment_convoy after insert or update of status on public.tax_assessments
for each row execute function private.ev_assessment_convoy();

-- -----------------------------------------------------------------------------
-- Préfecture : convoyeurs, affectations, ordres manuels, réception des dépôts
-- -----------------------------------------------------------------------------
create or replace function public.convoy_designate(p_company uuid, p_on boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare c public.companies;
begin
  perform private.require_perm('convoy.manage');
  select * into c from public.companies where id = p_company for update;
  if c.id is null then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if p_on and not c.active then raise exception 'Entreprise inactive' using errcode = '22023'; end if;
  if not p_on and exists (select 1 from public.convoy_orders where convoy_id = p_company
      and (status in ('a_planifier', 'planifie') or (status = 'effectue' and deposit_id is null))) then
    raise exception 'Ce convoyeur a encore des collectes en cours ou à déposer : réaffectez-les ou attendez le dépôt' using errcode = '22023';
  end if;
  if not p_on and exists (select 1 from public.convoy_deposits where convoy_id = p_company and status = 'prevu') then
    raise exception 'Un dépôt de ce convoyeur est en attente de réception' using errcode = '22023';
  end if;
  update public.companies set convoyeur = p_on, convoyeur_since = case when p_on then coalesce(convoyeur_since, now()) end where id = p_company;
  if not p_on then update public.companies set convoyeur_id = null where convoyeur_id = p_company; end if;
  perform private.audit(case when p_on then 'convoy_designate' else 'convoy_undesignate' end, 'companies', p_company::text, null, null, 'fiscalite', p_reason);
  perform private.notify_company(p_company, 'fiscalite',
    case when p_on then 'Votre entreprise est désignée convoyeur de fonds' else 'Votre entreprise n’est plus convoyeur de fonds' end,
    case when p_on then '/convoyage/' || p_company else '/entreprise/' || p_company end, 'high', null);
end $$;

create or replace function public.convoy_assign(p_company uuid, p_convoy uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('convoy.manage');
  if p_convoy is not null and not exists (select 1 from public.companies where id = p_convoy and convoyeur and active) then
    raise exception 'Cette entreprise n’est pas convoyeur de fonds' using errcode = '22023';
  end if;
  update public.companies set convoyeur_id = p_convoy where id = p_company;
  if not found then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  perform private.audit('convoy_assign', 'companies', p_company::text, null, jsonb_build_object('convoyeur', p_convoy), 'fiscalite');
end $$;

create or replace function public.convoy_order_create(p_company uuid, p_direction text, p_amount bigint, p_label text, p_convoy uuid default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_convoy uuid; v_id uuid;
begin
  perform private.require_perm('convoy.manage');
  if p_direction not in ('recuperer', 'remettre') then raise exception 'Sens invalide' using errcode = '22023'; end if;
  if p_amount is null or p_amount <= 0 then raise exception 'Montant invalide' using errcode = '22023'; end if;
  if coalesce(trim(p_label), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  if not exists (select 1 from public.companies where id = p_company) then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  v_convoy := coalesce(p_convoy, private.convoy_route(p_company));
  if v_convoy is null or not exists (select 1 from public.companies where id = v_convoy and convoyeur and active) then
    raise exception 'Aucun convoyeur de fonds désigné' using errcode = '22023';
  end if;
  v_id := private.convoy_order_new(p_company, v_convoy, p_direction, p_amount, trim(p_label), null);
  perform private.audit('convoy_order_create', 'convoy_orders', v_id::text, null, jsonb_build_object('sens', p_direction, 'montant', p_amount), 'fiscalite', p_label);
  return v_id;
end $$;

create or replace function public.convoy_order_cancel(p_order uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders;
begin
  perform private.require_perm('convoy.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null or o.status not in ('a_planifier', 'planifie') then raise exception 'Ordre introuvable ou déjà effectué' using errcode = 'P0002'; end if;
  update public.convoy_orders set status = 'annule', cancel_reason = trim(p_reason) where id = o.id;
  perform private.convoy_log(o.id, 'Ordre annulé par la Préfecture', p_reason);
  perform private.notify_company(o.convoy_id, 'fiscalite', 'Collecte annulée : ' || o.ref, '/convoyage/' || o.convoy_id, 'normal', null);
  perform private.notify_company(o.company_id, 'fiscalite', 'Collecte de fonds annulée : ' || o.ref, '/entreprise/' || o.company_id || '?onglet=collecte', 'normal', null);
  perform private.audit('convoy_order_cancel', 'convoy_orders', o.id::text, null, null, 'fiscalite', p_reason);
end $$;

create or replace function public.convoy_order_reassign(p_order uuid, p_convoy uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; v_name text;
begin
  perform private.require_perm('convoy.manage');
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null or o.status not in ('a_planifier', 'planifie') then raise exception 'Ordre introuvable ou déjà effectué' using errcode = 'P0002'; end if;
  select name into v_name from public.companies where id = p_convoy and convoyeur and active;
  if v_name is null then raise exception 'Cette entreprise n’est pas convoyeur de fonds' using errcode = '22023'; end if;
  if p_convoy = o.convoy_id then return; end if;
  update public.convoy_orders set convoy_id = p_convoy where id = o.id;
  perform private.convoy_unschedule(o.id);
  perform private.convoy_log(o.id, 'Confié à ' || v_name);
  perform private.notify_company(p_convoy, 'fiscalite', 'Collecte à effectuer : ' || o.ref, '/convoyage/' || p_convoy, 'normal', null);
  perform private.notify_company(o.company_id, 'fiscalite', 'Collecte de fonds : nouveau convoyeur, reprenez rendez-vous', '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
end $$;

create or replace function public.convoy_deposit_receive(p_deposit uuid, p_amount bigint, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.convoy_deposits; o record; v_name text := private.actor_name(); v_assess uuid; v_due bigint; v_paid bigint;
begin
  perform private.require_perm('convoy.manage');
  select * into d from public.convoy_deposits where id = p_deposit for update;
  if d.id is null or d.status <> 'prevu' then raise exception 'Dépôt introuvable ou déjà réceptionné' using errcode = 'P0002'; end if;
  if p_amount is null or p_amount < 0 then raise exception 'Montant reçu invalide' using errcode = '22023'; end if;
  if p_amount <> d.net and coalesce(trim(p_note), '') = '' then
    raise exception 'Le montant reçu diffère du montant attendu : expliquez l’écart' using errcode = '22023';
  end if;
  update public.convoy_deposits set status = case when p_amount = d.net then 'recu' else 'ecart' end, received_at = now(),
    received_amount = p_amount, received_note = nullif(trim(p_note), ''), received_by = auth.uid(), received_by_name = v_name
  where id = d.id;
  -- Les sommes collectées sont enregistrées comme paiements des entreprises, à la date du passage.
  for o in select * from public.convoy_orders where deposit_id = d.id and direction = 'recuperer' and passage_amount > 0 loop
    select a.id, a.amount into v_assess, v_due from public.tax_assessments a
      where a.id = o.assessment_id and a.company_id = o.company_id and a.status = 'a_payer' for update;
    insert into public.company_payments(company_id, assessment_id, amount, paid_at, method, note, recorded_by, recorded_by_name, idempotency_key)
    values (o.company_id, v_assess, o.passage_amount, o.passage_at, 'convoyeur', 'Collecte ' || o.ref || ' — dépôt ' || d.ref, auth.uid(), v_name, 'convoy-' || o.id)
    on conflict (idempotency_key) do nothing;
    if v_assess is not null then
      select coalesce(sum(amount), 0) into v_paid from public.company_payments where assessment_id = v_assess;
      if v_paid >= v_due then update public.tax_assessments set status = 'payee', paid_at = o.passage_at where id = v_assess; end if;
    end if;
    perform private.convoy_log(o.id, 'Fonds déposés à la Préfecture', d.ref);
    perform private.notify_company(o.company_id, 'fiscalite', 'Paiement enregistré : ' || private.euro(o.passage_amount) || ' collectés par le convoyeur',
      '/entreprise/' || o.company_id, 'normal', 'convoy-paid-' || o.id);
    v_assess := null;
  end loop;
  perform private.notify_company(d.convoy_id, 'fiscalite', 'Dépôt ' || d.ref || ' réceptionné par la Préfecture : ' || private.euro(p_amount),
    '/convoyage/' || d.convoy_id || '?onglet=depots', 'normal', 'convoy-recv-' || d.id);
  perform private.audit('convoy_deposit_receive', 'convoy_deposits', d.id::text, null,
    jsonb_build_object('attendu', d.net, 'recu', p_amount), 'fiscalite', p_note);
end $$;

-- -----------------------------------------------------------------------------
-- Convoyeur : plages horaires, passages, dépôt
-- -----------------------------------------------------------------------------
create or replace function public.convoy_slot_create(p_convoy uuid, p_start timestamptz, p_end timestamptz, p_step int default 15,
  p_note text default null, p_weeks int default 1)
returns int language plpgsql security definer set search_path = '' as $$
declare i int;
begin
  if not private.convoy_member(p_convoy) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'Plage horaire invalide' using errcode = '22023'; end if;
  if p_end - p_start > interval '24 hours' then raise exception 'Une plage ne peut pas dépasser 24 heures' using errcode = '22023'; end if;
  if p_end <= now() then raise exception 'La plage est déjà passée' using errcode = '22023'; end if;
  if coalesce(p_step, 0) not between 5 and 240 then raise exception 'Durée d’un passage : entre 5 et 240 minutes' using errcode = '22023'; end if;
  if coalesce(p_weeks, 0) not between 1 and 12 then raise exception 'Répétition : de 1 à 12 semaines' using errcode = '22023'; end if;
  for i in 0 .. p_weeks - 1 loop
    insert into public.convoy_slots(convoy_id, starts_at, ends_at, step_minutes, note, created_by)
    values (p_convoy, p_start + make_interval(days => 7 * i), p_end + make_interval(days => 7 * i), p_step, nullif(trim(p_note), ''), auth.uid());
  end loop;
  return p_weeks;
end $$;

create or replace function public.convoy_slot_cancel(p_slot uuid, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare s public.convoy_slots; o record; n int := 0;
begin
  select * into s from public.convoy_slots where id = p_slot for update;
  if s.id is null or s.cancelled_at is not null then raise exception 'Plage introuvable ou déjà annulée' using errcode = 'P0002'; end if;
  if not private.convoy_member(s.convoy_id) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.convoy_slots set cancelled_at = now(), cancel_reason = trim(p_reason) where id = s.id;
  for o in select * from public.convoy_orders where slot_id = s.id and status = 'planifie' loop
    perform private.convoy_unschedule(o.id);
    perform private.convoy_log(o.id, 'Rendez-vous annulé par le convoyeur', p_reason);
    perform private.notify_company(o.company_id, 'fiscalite', 'Rendez-vous de collecte annulé par le convoyeur : reprenez rendez-vous',
      '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.convoy_passage(p_order uuid, p_done boolean, p_amount bigint default null, p_observations text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; v_amount bigint; v_obs text := nullif(trim(p_observations), ''); v_name text;
begin
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not private.convoy_member(o.convoy_id) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if o.status not in ('a_planifier', 'planifie') then raise exception 'Ce passage est déjà traité' using errcode = '22023'; end if;
  select name into v_name from public.companies where id = o.company_id;
  if p_done then
    v_amount := coalesce(p_amount, o.amount);
    if v_amount <= 0 then raise exception 'Montant invalide' using errcode = '22023'; end if;
    if v_amount <> o.amount and v_obs is null then
      raise exception 'Le montant diffère de celui attendu : ajoutez une observation' using errcode = '22023';
    end if;
    update public.convoy_orders set status = 'effectue', passage_at = now(), passage_amount = v_amount, observations = v_obs,
      passage_by_name = private.actor_name() where id = o.id;
    perform private.convoy_log(o.id, 'Passage validé : ' || private.euro(v_amount) || case when o.direction = 'recuperer' then ' récupérés' else ' remis' end, v_obs);
    perform private.notify_company(o.company_id, 'fiscalite',
      'Passage du convoyeur validé : ' || private.euro(v_amount) || case when o.direction = 'recuperer' then ' collectés' else ' remis' end,
      '/entreprise/' || o.company_id || '?onglet=collecte', 'normal', 'convoy-done-' || o.id);
  else
    if v_obs is null then raise exception 'Indiquez pourquoi le passage n’a pas eu lieu' using errcode = '22023'; end if;
    perform private.convoy_unschedule(o.id);
    update public.convoy_orders set observations = v_obs where id = o.id;
    perform private.convoy_log(o.id, 'Passage non effectué', v_obs);
    perform private.notify_company(o.company_id, 'fiscalite', 'Passage du convoyeur non effectué : reprenez rendez-vous',
      '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
    perform private.notify_perm('convoy.manage', 'fiscalite', 'Collecte non effectuée : ' || v_name || ' (' || o.ref || ')', v_obs,
      '/fiscalite/convoyage', 'normal', 'convoy_orders', o.id::text, null);
  end if;
end $$;

-- « Valider la collecte » : regroupe les passages validés dans un dépôt à la Préfecture.
create or replace function public.convoy_deposit_create(p_convoy uuid, p_at timestamptz, p_note text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text := private.new_ref('DEP'); v_col bigint; v_giv bigint; n int; v_name text;
begin
  if not private.convoy_member(p_convoy) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if p_at is null or p_at <= now() then raise exception 'Choisissez une date et une heure à venir pour le dépôt' using errcode = '22023'; end if;
  select count(*), coalesce(sum(passage_amount) filter (where direction = 'recuperer'), 0), coalesce(sum(passage_amount) filter (where direction = 'remettre'), 0)
    into n, v_col, v_giv from public.convoy_orders where convoy_id = p_convoy and status = 'effectue' and deposit_id is null;
  if n = 0 then raise exception 'Aucun passage validé à déposer' using errcode = '22023'; end if;
  insert into public.convoy_deposits(ref, convoy_id, scheduled_at, collected, given, net, orders_count, note, declared_by, declared_by_name)
  values (v_ref, p_convoy, p_at, v_col, v_giv, v_col - v_giv, n, nullif(trim(p_note), ''), auth.uid(), private.actor_name())
  returning id into v_id;
  update public.convoy_orders set deposit_id = v_id where convoy_id = p_convoy and status = 'effectue' and deposit_id is null;
  insert into public.convoy_order_events(order_id, action, note, by_name)
    select id, 'Collecte validée — dépôt ' || v_ref || ' prévu le ' || private.convoy_fmt(p_at), null, private.actor_name()
    from public.convoy_orders where deposit_id = v_id;
  select name into v_name from public.companies where id = p_convoy;
  perform private.notify_perm('convoy.manage', 'fiscalite', 'Dépôt de fonds à la Préfecture le ' || private.convoy_fmt(p_at),
    v_name || ' · ' || n || ' collecte(s) · ' || private.euro(v_col - v_giv) || ' à déposer', '/fiscalite/convoyage?onglet=depots', 'high',
    'convoy_deposits', v_id::text, 'convoy-dep-' || v_id);
  perform private.audit('convoy_deposit_create', 'convoy_deposits', v_id::text, null,
    jsonb_build_object('collecte', v_col, 'remis', v_giv, 'net', v_col - v_giv, 'date', p_at), 'fiscalite', p_note);
  return v_id;
end $$;

create or replace function public.convoy_deposit_reschedule(p_deposit uuid, p_at timestamptz, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.convoy_deposits; v_name text;
begin
  select * into d from public.convoy_deposits where id = p_deposit for update;
  if d.id is null or d.status <> 'prevu' then raise exception 'Dépôt introuvable ou déjà réceptionné' using errcode = 'P0002'; end if;
  if not private.convoy_member(d.convoy_id) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if p_at is null or p_at <= now() then raise exception 'Choisissez une date et une heure à venir pour le dépôt' using errcode = '22023'; end if;
  update public.convoy_deposits set scheduled_at = p_at where id = d.id;
  select name into v_name from public.companies where id = d.convoy_id;
  perform private.notify_perm('convoy.manage', 'fiscalite', 'Dépôt de fonds reporté au ' || private.convoy_fmt(p_at),
    v_name || ' · ' || d.ref || coalesce(' — ' || nullif(trim(p_reason), ''), ''), '/fiscalite/convoyage?onglet=depots', 'high',
    'convoy_deposits', d.id::text, 'convoy-dep-' || d.id || '-' || extract(epoch from p_at)::bigint);
  perform private.audit('convoy_deposit_reschedule', 'convoy_deposits', d.id::text, jsonb_build_object('date', d.scheduled_at), jsonb_build_object('date', p_at), 'fiscalite', p_reason);
end $$;

-- -----------------------------------------------------------------------------
-- Entreprise : rendez-vous
-- -----------------------------------------------------------------------------
create or replace function public.convoy_available_times(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.convoy_orders;
begin
  select * into o from public.convoy_orders where id = p_order;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not (private.has_company_access(o.company_id) or private.convoy_member(o.convoy_id) or private.has_perm('convoy.manage')) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object('slot', x.slot, 'at', x.at, 'note', x.note) order by x.at) from (
      select s.id as slot, t as at, s.note
      from public.convoy_slots s, generate_series(s.starts_at, s.ends_at - make_interval(mins => s.step_minutes), make_interval(mins => s.step_minutes)) t
      where s.convoy_id = o.convoy_id and s.cancelled_at is null and s.ends_at > now() and s.starts_at < now() + interval '30 days'
        and t > now()
        and not exists (select 1 from public.convoy_orders b where b.slot_id = s.id and b.appointment_at = t and b.status = 'planifie' and b.id <> o.id)
      order by t limit 400) x), '[]'::jsonb);
end $$;

create or replace function public.convoy_book(p_order uuid, p_slot uuid, p_at timestamptz, p_place text, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; s public.convoy_slots; v_name text;
begin
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not (private.has_company_access(o.company_id) or private.has_perm('convoy.manage')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if o.status not in ('a_planifier', 'planifie') then raise exception 'Cette collecte n’attend plus de rendez-vous' using errcode = '22023'; end if;
  if length(coalesce(trim(p_place), '')) < 2 then raise exception 'Indiquez le lieu du passage' using errcode = '22023'; end if;
  select * into s from public.convoy_slots where id = p_slot;
  if s.id is null or s.convoy_id <> o.convoy_id or s.cancelled_at is not null then raise exception 'Plage horaire indisponible' using errcode = '22023'; end if;
  if p_at is null or p_at <= now() or p_at < s.starts_at or p_at + make_interval(mins => s.step_minutes) > s.ends_at
     or (extract(epoch from (p_at - s.starts_at))::bigint % (s.step_minutes * 60)) <> 0 then
    raise exception 'Horaire hors de la plage proposée' using errcode = '22023';
  end if;
  begin
    update public.convoy_orders set status = 'planifie', slot_id = s.id, appointment_at = p_at, place = trim(p_place),
      appointment_note = nullif(trim(p_note), ''), booked_by_name = private.actor_name() where id = o.id;
  exception when unique_violation then
    raise exception 'Cet horaire vient d’être réservé : choisissez-en un autre' using errcode = '23505';
  end;
  perform private.convoy_log(o.id, 'Rendez-vous ' || case when o.status = 'planifie' then 'déplacé' else 'pris' end || ' : ' || private.convoy_fmt(p_at), trim(p_place));
  select name into v_name from public.companies where id = o.company_id;
  perform private.notify_company(o.convoy_id, 'fiscalite', 'Rendez-vous de collecte : ' || v_name || ' le ' || private.convoy_fmt(p_at),
    '/convoyage/' || o.convoy_id, 'normal', null);
end $$;

create or replace function public.convoy_unbook(p_order uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; v_name text;
begin
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not (private.has_company_access(o.company_id) or private.has_perm('convoy.manage')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if o.status <> 'planifie' then raise exception 'Aucun rendez-vous à annuler' using errcode = '22023'; end if;
  perform private.convoy_unschedule(o.id);
  perform private.convoy_log(o.id, 'Rendez-vous annulé par l’entreprise');
  select name into v_name from public.companies where id = o.company_id;
  perform private.notify_company(o.convoy_id, 'fiscalite', 'Rendez-vous annulé : ' || v_name || ' (' || private.convoy_fmt(o.appointment_at) || ')',
    '/convoyage/' || o.convoy_id, 'normal', null);
end $$;

-- -----------------------------------------------------------------------------
-- Lectures
-- -----------------------------------------------------------------------------
-- p_convoy : vue du convoyeur ; p_company : vue de l'entreprise ; aucun : Préfecture.
create or replace function public.convoy_orders_list(p_convoy uuid default null, p_company uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if p_convoy is not null then
    if not (private.convoy_member(p_convoy) or private.convoy_staff()) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  elsif p_company is not null then
    if not (private.has_company_access(p_company) or private.convoy_staff()) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  elsif not private.convoy_staff() then raise exception 'Permission refusée' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(o) || jsonb_build_object(
      'company_name', c.name, 'company_code', c.code, 'convoy_name', v.name,
      'deposit_ref', d.ref, 'deposit_status', d.status, 'deposit_at', d.scheduled_at,
      'events', coalesce((select jsonb_agg(jsonb_build_object('action', e.action, 'note', e.note, 'by', e.by_name, 'at', e.at) order by e.at)
                          from public.convoy_order_events e where e.order_id = o.id), '[]'::jsonb))
      order by case o.status when 'planifie' then 0 when 'a_planifier' then 1 when 'effectue' then 2 else 3 end, o.appointment_at nulls last, o.created_at desc)
    from (select * from public.convoy_orders x
          where (p_convoy is null or x.convoy_id = p_convoy) and (p_company is null or x.company_id = p_company)
          order by x.created_at desc limit 500) o
    join public.companies c on c.id = o.company_id
    join public.companies v on v.id = o.convoy_id
    left join public.convoy_deposits d on d.id = o.deposit_id), '[]'::jsonb);
end $$;

create or replace function public.convoy_deposits_list(p_convoy uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not ((p_convoy is not null and private.convoy_member(p_convoy)) or private.convoy_staff()) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(d) || jsonb_build_object('convoy_name', v.name,
      'orders', (select coalesce(jsonb_agg(jsonb_build_object('ref', o.ref, 'company_name', c.name, 'direction', o.direction, 'amount', o.amount,
                   'passage_amount', o.passage_amount, 'passage_at', o.passage_at, 'observations', o.observations) order by c.name), '[]'::jsonb)
                 from public.convoy_orders o join public.companies c on c.id = o.company_id where o.deposit_id = d.id))
      order by case d.status when 'prevu' then 0 else 1 end, d.scheduled_at desc)
    from public.convoy_deposits d join public.companies v on v.id = d.convoy_id
    where p_convoy is null or d.convoy_id = p_convoy), '[]'::jsonb);
end $$;

create or replace function public.convoy_slots_list(p_convoy uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.convoy_member(p_convoy) or private.convoy_staff()) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return coalesce((
    select jsonb_agg(to_jsonb(s) || jsonb_build_object(
      'capacity', floor(extract(epoch from (s.ends_at - s.starts_at)) / (s.step_minutes * 60))::int,
      'booked', (select coalesce(jsonb_agg(jsonb_build_object('order', o.id, 'ref', o.ref, 'at', o.appointment_at, 'company_name', c.name, 'place', o.place) order by o.appointment_at), '[]'::jsonb)
                 from public.convoy_orders o join public.companies c on c.id = o.company_id where o.slot_id = s.id and o.status = 'planifie'))
      order by s.starts_at)
    from public.convoy_slots s
    where s.convoy_id = p_convoy and s.ends_at > now() - interval '14 days'), '[]'::jsonb);
end $$;

create or replace function public.convoy_overview()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.convoy_staff() then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return jsonb_build_object(
    'convoyeurs', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'since', c.convoyeur_since,
        'en_cours', (select count(*) from public.convoy_orders o where o.convoy_id = c.id and o.status in ('a_planifier', 'planifie')),
        'a_deposer', (select count(*) from public.convoy_orders o where o.convoy_id = c.id and o.status = 'effectue' and o.deposit_id is null),
        'entreprises', (select count(*) from public.companies x where x.convoyeur_id = c.id)) order by c.convoyeur_since)
      from public.companies c where c.convoyeur), '[]'::jsonb),
    'entreprises', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'code', c.code, 'name', c.name, 'convoyeur', c.convoyeur,
        'convoyeur_id', c.convoyeur_id) order by c.name) from public.companies c where c.active), '[]'::jsonb),
    'parDefaut', (select id from public.companies where convoyeur and active order by convoyeur_since nulls last, created_at limit 1));
end $$;


-- -----------------------------------------------------------------------------
-- « À faire » : entreprises, convoyeurs et Préfecture
-- -----------------------------------------------------------------------------
create or replace function private.convoy_todo() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare items jsonb := '[]'::jsonb; r record;
begin
  for r in select m.company_id, m.name, (x.convoyeur and x.active) as convoyeur from public.my_companies() m join public.companies x on x.id = m.company_id loop
    if exists (select 1 from public.convoy_orders where company_id = r.company_id and status = 'a_planifier') then
      items := items || jsonb_build_object('cle', 'collecte-' || r.company_id, 'libelle', 'Collecte de fonds : rendez-vous à prendre (' || r.name || ')',
        'nombre', (select count(*) from public.convoy_orders where company_id = r.company_id and status = 'a_planifier'),
        'lien', '/entreprise/' || r.company_id || '?onglet=collecte', 'priorite', 'haute');
    end if;
    if r.convoyeur then
      if exists (select 1 from public.convoy_orders where convoy_id = r.company_id and status = 'planifie' and appointment_at < now() + interval '1 day') then
        items := items || jsonb_build_object('cle', 'passages-' || r.company_id, 'libelle', 'Passages de collecte à effectuer',
          'nombre', (select count(*) from public.convoy_orders where convoy_id = r.company_id and status = 'planifie' and appointment_at < now() + interval '1 day'),
          'lien', '/convoyage/' || r.company_id, 'priorite', 'haute');
      end if;
      if exists (select 1 from public.convoy_orders where convoy_id = r.company_id and status = 'effectue' and deposit_id is null) then
        items := items || jsonb_build_object('cle', 'depot-' || r.company_id, 'libelle', 'Collecte à valider et à déposer à la Préfecture',
          'nombre', (select count(*) from public.convoy_orders where convoy_id = r.company_id and status = 'effectue' and deposit_id is null),
          'lien', '/convoyage/' || r.company_id, 'priorite', 'normale');
      end if;
    end if;
  end loop;
  if private.has_perm('convoy.manage') and exists (select 1 from public.convoy_deposits where status = 'prevu') then
    items := items || jsonb_build_object('cle', 'depots', 'libelle', 'Dépôts de fonds à réceptionner',
      'nombre', (select count(*) from public.convoy_deposits where status = 'prevu'), 'lien', '/fiscalite/convoyage?onglet=depots', 'priorite', 'haute');
  end if;
  return items;
end $$;

do $$
declare src text;
begin
  -- Ajoute les éléments du convoyage à la fonction « À faire » existante, sans la réécrire.
  select pg_get_functiondef('public.my_todo()'::regprocedure) into src;
  if position('private.convoy_todo()' in src) = 0 then
    src := regexp_replace(src, 'return items;\s*end\s*\$function\$\s*$', 'items := items || private.convoy_todo();
  return items;
end $function$
');
    if position('private.convoy_todo()' in src) = 0 then raise exception 'my_todo : point d''insertion introuvable'; end if;
    execute src;
  end if;
end $$;

grant execute on function public.convoy_designate(uuid, boolean, text), public.convoy_assign(uuid, uuid),
  public.convoy_order_create(uuid, text, bigint, text, uuid), public.convoy_order_cancel(uuid, text), public.convoy_order_reassign(uuid, uuid),
  public.convoy_deposit_receive(uuid, bigint, text), public.convoy_slot_create(uuid, timestamptz, timestamptz, int, text, int),
  public.convoy_slot_cancel(uuid, text), public.convoy_passage(uuid, boolean, bigint, text), public.convoy_deposit_create(uuid, timestamptz, text),
  public.convoy_deposit_reschedule(uuid, timestamptz, text), public.convoy_available_times(uuid), public.convoy_book(uuid, uuid, timestamptz, text, text),
  public.convoy_unbook(uuid), public.convoy_orders_list(uuid, uuid), public.convoy_deposits_list(uuid), public.convoy_slots_list(uuid),
  public.convoy_overview() to authenticated;
