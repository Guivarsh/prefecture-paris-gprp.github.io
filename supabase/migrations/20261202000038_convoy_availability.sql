-- =============================================================================
-- Convoyage de fonds : rendez-vous inversé
-- Ce sont désormais les entreprises qui publient leurs disponibilités (créneaux
-- et lieu de passage) ; le convoyeur de fonds choisit l'heure du rendez-vous
-- dans l'une de ces disponibilités. Les plages horaires des convoyeurs sont
-- supprimées.
-- =============================================================================

create table public.convoy_availability (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id),
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  place text not null check (length(place) between 2 and 200),
  note text check (length(note) <= 300),
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now(),
  check (ends_at > starts_at and ends_at - starts_at <= interval '24 hours')
);
create index convoy_availability_company_idx on public.convoy_availability(company_id, starts_at);
alter table public.convoy_availability enable row level security;
create policy convoy_availability_read on public.convoy_availability for select to authenticated
  using (private.has_any_perm(array['convoy.manage', 'finance.read']));
grant select on public.convoy_availability to authenticated;

-- Fin des plages des convoyeurs : les rendez-vous en cours sont remis à fixer.
update public.convoy_orders set status = 'a_planifier', appointment_at = null, appointment_note = null, booked_by_name = null, place = null
where status = 'planifie';
drop function if exists public.convoy_slot_create(uuid, timestamptz, timestamptz, int, text, int);
drop function if exists public.convoy_slot_cancel(uuid, text);
drop function if exists public.convoy_slots_list(uuid);
drop function if exists public.convoy_available_times(uuid);
drop function if exists public.convoy_book(uuid, uuid, timestamptz, text, text);
drop function if exists public.convoy_unbook(uuid);
drop index if exists public.convoy_orders_slot_time;
alter table public.convoy_orders drop column slot_id;
drop table public.convoy_slots;

alter table public.convoy_orders add column availability_id uuid references public.convoy_availability(id);
-- Un convoyeur ne peut pas avoir deux rendez-vous à la même heure.
create unique index convoy_orders_convoy_time on public.convoy_orders(convoy_id, appointment_at) where status = 'planifie';

-- -----------------------------------------------------------------------------
-- Outils internes
-- -----------------------------------------------------------------------------
create or replace function private.convoy_unschedule(p_order uuid) returns void language sql security definer set search_path = '' as $$
  update public.convoy_orders set status = 'a_planifier', availability_id = null, appointment_at = null, appointment_note = null,
    booked_by_name = null, place = null
  where id = p_order
$$;

-- L'entreprise a-t-elle au moins une disponibilité à venir ?
create or replace function private.convoy_has_availability(p_company uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.convoy_availability
                 where company_id = p_company and cancelled_at is null and ends_at > now() + interval '5 minutes')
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
    'Collecte à effectuer : ' || v_name || ' — ' || private.euro(p_amount) || case when p_direction = 'recuperer' then ' à récupérer' else ' à remettre' end
      || case when private.convoy_has_availability(p_company) then ' (disponibilités publiées : fixez le rendez-vous)' else '' end,
    '/convoyage/' || p_convoy, 'normal', 'convoy-new-' || v_id);
  if not private.convoy_has_availability(p_company) then
    perform private.notify_company(p_company, 'fiscalite',
      'Collecte de fonds : indiquez vos disponibilités au convoyeur (' || private.euro(p_amount) || case when p_direction = 'recuperer' then ' à verser)' else ' à recevoir)' end,
      '/entreprise/' || p_company || '?onglet=collecte', 'high', 'convoy-book-' || v_id);
  end if;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- Entreprise : disponibilités
-- -----------------------------------------------------------------------------
create or replace function public.convoy_availability_add(p_company uuid, p_start timestamptz, p_end timestamptz, p_place text,
  p_note text default null, p_weeks int default 1)
returns int language plpgsql security definer set search_path = '' as $$
declare i int; v_name text; r record;
begin
  if not (private.has_company_access(p_company) or private.has_perm('convoy.manage')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if p_start is null or p_end is null or p_end <= p_start then raise exception 'Créneau invalide' using errcode = '22023'; end if;
  if p_end - p_start > interval '24 hours' then raise exception 'Un créneau ne peut pas dépasser 24 heures' using errcode = '22023'; end if;
  if p_end <= now() then raise exception 'Le créneau est déjà passé' using errcode = '22023'; end if;
  if length(coalesce(trim(p_place), '')) < 2 then raise exception 'Indiquez le lieu du passage' using errcode = '22023'; end if;
  if coalesce(p_weeks, 0) not between 1 and 12 then raise exception 'Répétition : de 1 à 12 semaines' using errcode = '22023'; end if;
  for i in 0 .. p_weeks - 1 loop
    insert into public.convoy_availability(company_id, starts_at, ends_at, place, note, created_by, created_by_name)
    values (p_company, p_start + make_interval(days => 7 * i), p_end + make_interval(days => 7 * i), trim(p_place),
      nullif(trim(p_note), ''), auth.uid(), private.actor_name());
  end loop;
  -- Prévient les convoyeurs qui ont un rendez-vous à fixer avec cette entreprise.
  select name into v_name from public.companies where id = p_company;
  for r in select distinct convoy_id from public.convoy_orders where company_id = p_company and status = 'a_planifier' loop
    perform private.notify_company(r.convoy_id, 'fiscalite', 'Disponibilités publiées : ' || v_name || ' — fixez le rendez-vous de collecte',
      '/convoyage/' || r.convoy_id, 'high', null);
  end loop;
  return p_weeks;
end $$;

create or replace function public.convoy_availability_cancel(p_id uuid, p_reason text)
returns int language plpgsql security definer set search_path = '' as $$
declare a public.convoy_availability; o record; n int := 0; v_name text;
begin
  select * into a from public.convoy_availability where id = p_id for update;
  if a.id is null or a.cancelled_at is not null then raise exception 'Disponibilité introuvable ou déjà retirée' using errcode = 'P0002'; end if;
  if not (private.has_company_access(a.company_id) or private.has_perm('convoy.manage')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  update public.convoy_availability set cancelled_at = now(), cancel_reason = trim(p_reason) where id = a.id;
  select name into v_name from public.companies where id = a.company_id;
  for o in select * from public.convoy_orders where availability_id = a.id and status = 'planifie' loop
    perform private.convoy_unschedule(o.id);
    perform private.convoy_log(o.id, 'Rendez-vous annulé : disponibilité retirée par l’entreprise', p_reason);
    perform private.notify_company(o.convoy_id, 'fiscalite',
      'Rendez-vous annulé par ' || v_name || ' (' || private.convoy_fmt(o.appointment_at) || ') : disponibilité retirée',
      '/convoyage/' || o.convoy_id, 'high', null);
    n := n + 1;
  end loop;
  return n;
end $$;

create or replace function public.convoy_availability_list(p_company uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_company_access(p_company) or private.convoy_staff()
          or exists (select 1 from public.convoy_orders o where o.company_id = p_company and private.convoy_member(o.convoy_id))) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  return coalesce((
    select jsonb_agg(to_jsonb(a) || jsonb_build_object(
      'booked', (select coalesce(jsonb_agg(jsonb_build_object('order', o.id, 'ref', o.ref, 'at', o.appointment_at, 'convoy_name', v.name) order by o.appointment_at), '[]'::jsonb)
                 from public.convoy_orders o join public.companies v on v.id = o.convoy_id where o.availability_id = a.id and o.status = 'planifie'))
      order by a.starts_at)
    from public.convoy_availability a
    where a.company_id = p_company and a.ends_at > now() - interval '14 days'), '[]'::jsonb);
end $$;

-- -----------------------------------------------------------------------------
-- Convoyeur : fixer le rendez-vous
-- -----------------------------------------------------------------------------
-- Disponibilités à venir de l'entreprise (30 jours) et horaires déjà pris par le convoyeur.
create or replace function public.convoy_schedule_options(p_order uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.convoy_orders;
begin
  select * into o from public.convoy_orders where id = p_order;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not (private.convoy_member(o.convoy_id) or private.has_company_access(o.company_id) or private.has_perm('convoy.manage')) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  return jsonb_build_object(
    'windows', coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'starts_at', a.starts_at, 'ends_at', a.ends_at, 'place', a.place, 'note', a.note) order by a.starts_at)
      from public.convoy_availability a
      where a.company_id = o.company_id and a.cancelled_at is null and a.ends_at > now() + interval '5 minutes'
        and a.starts_at < now() + interval '30 days'), '[]'::jsonb),
    'busy', coalesce((select jsonb_agg(jsonb_build_object('at', b.appointment_at, 'company_name', c.name) order by b.appointment_at)
      from public.convoy_orders b join public.companies c on c.id = b.company_id
      where b.convoy_id = o.convoy_id and b.status = 'planifie' and b.id <> o.id
        and b.appointment_at > now() and b.appointment_at < now() + interval '31 days'), '[]'::jsonb));
end $$;

create or replace function public.convoy_schedule(p_order uuid, p_availability uuid, p_at timestamptz, p_note text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; a public.convoy_availability; v_name text;
begin
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  if not (private.convoy_member(o.convoy_id) or private.has_perm('convoy.manage')) then raise exception 'Réservé au convoyeur de fonds' using errcode = '42501'; end if;
  if o.status not in ('a_planifier', 'planifie') then raise exception 'Cette collecte n’attend plus de rendez-vous' using errcode = '22023'; end if;
  select * into a from public.convoy_availability where id = p_availability;
  if a.id is null or a.company_id <> o.company_id or a.cancelled_at is not null then
    raise exception 'Disponibilité de l’entreprise introuvable' using errcode = '22023';
  end if;
  if p_at is null or p_at <= now() then raise exception 'Choisissez un horaire à venir' using errcode = '22023'; end if;
  if p_at < a.starts_at or p_at >= a.ends_at then raise exception 'Horaire en dehors des disponibilités de l’entreprise' using errcode = '22023'; end if;
  if extract(second from p_at) <> 0 or extract(minute from p_at)::int % 5 <> 0 then
    raise exception 'Choisissez un horaire par pas de 5 minutes' using errcode = '22023';
  end if;
  begin
    update public.convoy_orders set status = 'planifie', availability_id = a.id, appointment_at = p_at, place = a.place,
      appointment_note = nullif(trim(p_note), ''), booked_by_name = private.actor_name() where id = o.id;
  exception when unique_violation then
    raise exception 'Vous avez déjà un rendez-vous à cet horaire : choisissez-en un autre' using errcode = '23505';
  end;
  perform private.convoy_log(o.id, 'Rendez-vous ' || case when o.status = 'planifie' then 'déplacé' else 'fixé' end || ' : ' || private.convoy_fmt(p_at), a.place);
  select name into v_name from public.companies where id = o.convoy_id;
  perform private.notify_company(o.company_id, 'fiscalite',
    'Rendez-vous de collecte ' || case when o.status = 'planifie' then 'déplacé' else 'fixé' end || ' : ' || v_name || ' passe le ' || private.convoy_fmt(p_at) || ' (' || a.place || ')',
    '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
end $$;

-- Annulation d'un rendez-vous fixé, par le convoyeur ou l'entreprise.
create or replace function public.convoy_unbook(p_order uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare o public.convoy_orders; v_by_convoy boolean; v_company text; v_convoy text; v_reason text := nullif(trim(p_reason), '');
begin
  select * into o from public.convoy_orders where id = p_order for update;
  if o.id is null then raise exception 'Ordre introuvable' using errcode = 'P0002'; end if;
  v_by_convoy := private.convoy_member(o.convoy_id);
  if not (v_by_convoy or private.has_company_access(o.company_id) or private.has_perm('convoy.manage')) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  if o.status <> 'planifie' then raise exception 'Aucun rendez-vous à annuler' using errcode = '22023'; end if;
  perform private.convoy_unschedule(o.id);
  select name into v_company from public.companies where id = o.company_id;
  select name into v_convoy from public.companies where id = o.convoy_id;
  if v_by_convoy then
    perform private.convoy_log(o.id, 'Rendez-vous annulé par le convoyeur', v_reason);
    perform private.notify_company(o.company_id, 'fiscalite',
      'Rendez-vous de collecte annulé par ' || v_convoy || ' (' || private.convoy_fmt(o.appointment_at) || ') : un nouvel horaire sera fixé',
      '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
  else
    perform private.convoy_log(o.id, 'Rendez-vous annulé par l’entreprise', v_reason);
    perform private.notify_company(o.convoy_id, 'fiscalite',
      'Rendez-vous annulé par ' || v_company || ' (' || private.convoy_fmt(o.appointment_at) || ') : fixez un nouvel horaire',
      '/convoyage/' || o.convoy_id, 'high', null);
  end if;
end $$;

-- Passage non effectué : le convoyeur fixera un nouveau rendez-vous.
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
    perform private.notify_company(o.company_id, 'fiscalite',
      'Passage du convoyeur non effectué : un nouveau rendez-vous sera fixé' || case when private.convoy_has_availability(o.company_id) then '' else ' (indiquez vos disponibilités)' end,
      '/entreprise/' || o.company_id || '?onglet=collecte', 'high', null);
    perform private.notify_perm('convoy.manage', 'fiscalite', 'Collecte non effectuée : ' || v_name || ' (' || o.ref || ')', v_obs,
      '/fiscalite/convoyage', 'normal', 'convoy_orders', o.id::text, null);
  end if;
end $$;

-- -----------------------------------------------------------------------------
-- Lectures
-- -----------------------------------------------------------------------------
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
      'has_availability', private.convoy_has_availability(o.company_id),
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

-- -----------------------------------------------------------------------------
-- « À faire »
-- -----------------------------------------------------------------------------
create or replace function private.convoy_todo() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare items jsonb := '[]'::jsonb; r record; n int;
begin
  for r in select m.company_id, m.name, (x.convoyeur and x.active) as convoyeur from public.my_companies() m join public.companies x on x.id = m.company_id loop
    if exists (select 1 from public.convoy_orders where company_id = r.company_id and status = 'a_planifier')
       and not private.convoy_has_availability(r.company_id) then
      items := items || jsonb_build_object('cle', 'collecte-' || r.company_id, 'libelle', 'Collecte de fonds : indiquez vos disponibilités (' || r.name || ')',
        'nombre', (select count(*) from public.convoy_orders where company_id = r.company_id and status = 'a_planifier'),
        'lien', '/entreprise/' || r.company_id || '?onglet=collecte', 'priorite', 'haute');
    end if;
    if r.convoyeur then
      select count(*) into n from public.convoy_orders o
        where o.convoy_id = r.company_id and o.status = 'a_planifier' and private.convoy_has_availability(o.company_id);
      if n > 0 then
        items := items || jsonb_build_object('cle', 'rdv-' || r.company_id, 'libelle', 'Rendez-vous de collecte à fixer',
          'nombre', n, 'lien', '/convoyage/' || r.company_id, 'priorite', 'haute');
      end if;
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

grant execute on function public.convoy_availability_add(uuid, timestamptz, timestamptz, text, text, int), public.convoy_availability_cancel(uuid, text),
  public.convoy_availability_list(uuid), public.convoy_schedule_options(uuid), public.convoy_schedule(uuid, uuid, timestamptz, text),
  public.convoy_unbook(uuid, text) to authenticated;
