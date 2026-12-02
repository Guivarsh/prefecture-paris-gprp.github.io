-- =============================================================================
-- Accueil : lecture de la carte d'identité
-- L'agent d'accueil peut lire une capture de la carte d'identité (lecture dans le
-- navigateur) : nom, prénoms, date de naissance, sexe, nationalité, taille et
-- numéro du document sont pré-remplis, la photo de la carte est conservée sur la
-- fiche visiteur et sur le passage. La capture complète n'est pas conservée.
-- =============================================================================

alter table public.visitors
  add column sex text check (sex in ('M', 'F', 'X')),
  add column nationality text check (nationality is null or length(nationality) <= 60),
  add column height_cm int check (height_cm between 50 and 250),
  add column id_number text check (id_number is null or length(id_number) <= 30),
  add column photo_path text;
alter table public.visits
  add column sex text check (sex in ('M', 'F', 'X')),
  add column nationality text check (nationality is null or length(nationality) <= 60),
  add column height_cm int check (height_cm between 50 and 250),
  add column id_number text check (id_number is null or length(id_number) <= 30),
  add column photo_path text;

-- Photos des visiteurs : visitor-photos/<uuid>.jpg, privées (accueil et signalements).
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('visitor-photos', 'visitor-photos', false, 2097152, array['image/jpeg'])
on conflict (id) do update set public = false, file_size_limit = 2097152, allowed_mime_types = array['image/jpeg'];
create policy visitor_photos_read on storage.objects for select to authenticated
  using (bucket_id = 'visitor-photos' and private.has_any_perm(array['security.visitors', 'security.watchlist']));
create policy visitor_photos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'visitor-photos' and private.has_perm('security.visitors') and name ~ '^[0-9a-f-]{36}\.jpg$');

create or replace function public.security_register_arrival(p_data jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_visitor uuid := nullif(p_data ->> 'visitor_id', '')::uuid; v_visit public.visits; v_lookup jsonb; v_ev public.expected_visitors; w jsonb;
  v_match text := 'aucun'; v_alert uuid;
  v_sex text := nullif(upper(trim(p_data ->> 'sex')), ''); v_nat text := nullif(trim(p_data ->> 'nationality'), '');
  v_height int := nullif(p_data ->> 'height_cm', '')::int; v_idnum text := nullif(upper(regexp_replace(coalesce(p_data ->> 'id_number', ''), '\s', '', 'g')), '');
  v_photo text := nullif(p_data ->> 'photo_path', '');
begin
  perform private.require_perm('security.visitors');
  if coalesce(trim(p_data ->> 'last_name'), '') = '' then raise exception 'Nom obligatoire' using errcode = '22023'; end if;
  if coalesce(trim(p_data ->> 'reason'), '') = '' then raise exception 'Motif de visite obligatoire' using errcode = '22023'; end if;
  if v_sex is not null and v_sex not in ('M', 'F', 'X') then raise exception 'Sexe invalide (M, F ou X)' using errcode = '22023'; end if;
  if v_height is not null and v_height not between 50 and 250 then raise exception 'Taille invalide' using errcode = '22023'; end if;
  if v_photo is not null and v_photo !~ '^[0-9a-f-]{36}\.jpg$' then raise exception 'Photo invalide' using errcode = '22023'; end if;
  if nullif(p_data ->> 'expected_visitor_id', '') is not null then
    select * into v_ev from public.expected_visitors where id = (p_data ->> 'expected_visitor_id')::uuid and status = 'attendu' for update;
    if v_ev.id is null then raise exception 'Visiteur attendu introuvable ou déjà traité' using errcode = 'P0002'; end if;
  end if;
  if v_visitor is null then
    insert into public.visitors(ref, last_name, first_name, birth_date, discord_id, organization, quality, created_by,
      sex, nationality, height_cm, id_number, photo_path)
    values (private.new_ref('VIS'), trim(p_data ->> 'last_name'), nullif(trim(p_data ->> 'first_name'), ''), nullif(p_data ->> 'birth_date', '')::date,
      nullif(p_data ->> 'discord_id', ''), nullif(trim(p_data ->> 'organization'), ''), nullif(trim(p_data ->> 'quality'), ''), auth.uid(),
      v_sex, v_nat, v_height, v_idnum, v_photo)
    returning id into v_visitor;
  elsif exists (select 1 from public.visitors where id = v_visitor and merged_into is not null) then
    raise exception 'Cette fiche a été rapprochée d''une autre fiche' using errcode = '22023';
  end if;

  insert into public.visits(ref, visitor_id, kind, last_name, first_name, birth_date, discord_id, organization, quality, reason,
    requested_agent_id, requested_service_id, appointment_id, expected_visitor_id, registered_by, registered_by_name, notes,
    sex, nationality, height_cm, id_number, photo_path)
  values (private.new_ref('ENT'), v_visitor, case when v_ev.id is not null then 'rendez_vous' else 'spontane' end,
    trim(p_data ->> 'last_name'), nullif(trim(p_data ->> 'first_name'), ''), nullif(p_data ->> 'birth_date', '')::date,
    nullif(p_data ->> 'discord_id', ''), nullif(trim(p_data ->> 'organization'), ''), nullif(trim(p_data ->> 'quality'), ''), trim(p_data ->> 'reason'),
    nullif(p_data ->> 'requested_agent_id', '')::uuid, nullif(p_data ->> 'requested_service_id', '')::uuid, v_ev.appointment_id, v_ev.id,
    auth.uid(), private.actor_name(), nullif(trim(p_data ->> 'notes'), ''),
    v_sex, v_nat, v_height, v_idnum, v_photo)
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

create or replace view public.visits_registry as
  select v.id, v.ref, v.visitor_id, v.kind, v.status, v.last_name, v.first_name, v.birth_date, v.discord_id, v.organization, v.quality, v.reason,
    v.requested_agent_id, v.requested_service_id, v.appointment_id, v.expected_visitor_id, v.arrived_at, v.registered_by_name, v.notes,
    case when private.has_perm('security.watchlist') then v.match_status end as match_status,
    case when private.has_perm('security.watchlist') then v.alert_entry_id end as alert_entry_id,
    v.departed_at, v.departed_by_name, v.exit_observations, v.cancel_reason,
    v.sex, v.nationality, v.height_cm, v.id_number, v.photo_path
  from public.visits v
  where private.has_any_perm(array['security.visitors', 'security.watchlist']);
