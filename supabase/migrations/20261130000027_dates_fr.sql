-- =============================================================================
-- 0027 — Dates au format jj/mm/aaaa dans les notifications (site et Discord).
-- Fonctions reprises à l'identique, seul le format des dates change.
-- =============================================================================

-- public.fiscal_tick (depuis 20261130000022_period_waivers.sql)
create or replace function public.fiscal_tick(p_now timestamptz default now())
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  r public.tax_rule_versions := private.current_tax_rules();
  v_period text; v_deadline timestamptz; v_open timestamptz; v_reminder timestamptz; v_hour int;
  c record; n_open int := 0; n_remind int := 0; n_missing int := 0;
begin
  if r.id is null then return jsonb_build_object('skipped', 'aucune règle fiscale'); end if;
  -- Période à déclarer = semaine précédente (Europe/Paris)
  v_period := private.period_add(private.period_of(p_now), -1);
  v_open := (private.period_monday(v_period) + 7)::timestamp at time zone 'Europe/Paris';
  v_deadline := private.period_deadline(v_period, (r.params ->> 'delaiJours')::int);
  v_hour := coalesce((r.params -> 'rappelEcheance' ->> 'heure')::int, 18);
  v_reminder := (v_deadline - interval '1 day')::timestamptz;
  v_reminder := ((v_reminder at time zone 'Europe/Paris')::date + make_time(v_hour, 0, 0))::timestamp at time zone 'Europe/Paris';

  for c in
    select co.id, co.name from public.companies co
    where co.active
      and coalesce(co.activity_start_period, private.period_of(co.created_at)) <= v_period
      and v_period >= coalesce(r.params ->> 'debutSuivi', '0000-S00')
      -- Pas de rappel pour une entreprise frappée d'une fermeture active
      and not exists (select 1 from public.company_sanctions s where s.company_id = co.id and s.kind = 'fermeture' and s.status in ('active', 'contestee'))
  loop
    if exists (select 1 from public.tax_declarations d where d.company_id = c.id and d.period = v_period and d.status in ('submitted', 'validated')) then
      continue;
    end if;
    -- Semaine dispensée par les Finances publiques : ni rappel, ni « manquante ».
    if exists (select 1 from public.company_period_waivers w where w.company_id = c.id and w.period = v_period and w.revoked_at is null) then
      continue;
    end if;
    if p_now >= v_open and p_now < v_deadline then
      perform private.enqueue_discord('periode_ouverte', 'open-' || c.id || '-' || v_period, c.id,
        'La période de déclaration ' || v_period || ' est ouverte jusqu''au ' ||
        to_char(v_deadline at time zone 'Europe/Paris' - interval '1 minute', 'DD/MM/YYYY à HH24"h"MI') || ' (heure de Paris).', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Période ' || v_period || ' ouverte à la déclaration', '/entreprise/' || c.id, 'normal', 'open-' || v_period);
      n_open := n_open + 1;
    end if;
    if coalesce((r.params -> 'rappelEcheance' ->> 'actif')::boolean, true) and p_now >= v_reminder and p_now < v_deadline then
      perform private.enqueue_discord('rappel_echeance', 'remind-' || c.id || '-' || v_period, c.id,
        'Rappel : la déclaration ' || v_period || ' doit être déposée avant ce soir 23h59 (heure de Paris).', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Rappel : échéance de déclaration ' || v_period, '/entreprise/' || c.id, 'high', 'remind-' || v_period);
      n_remind := n_remind + 1;
    end if;
    if p_now >= v_deadline then
      perform private.enqueue_discord('declaration_manquante', 'missing-' || c.id || '-' || v_period, c.id,
        'La déclaration ' || v_period || ' n''a pas été déposée dans le délai. Un dépôt tardif entraîne la majoration prévue.', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Déclaration ' || v_period || ' manquante', '/entreprise/' || c.id, 'urgent', 'missing-' || v_period);
      perform private.notify_perm('finance.declarations', 'fiscalite', 'Déclaration manquante : ' || c.name || ' (' || v_period || ')',
        null, '/entreprise/' || c.id, 'normal', 'companies', c.id::text, 'missing-' || c.id || '-' || v_period);
      n_missing := n_missing + 1;
    end if;
  end loop;
  return jsonb_build_object('period', v_period, 'opened', n_open, 'reminded', n_remind, 'missing', n_missing);
end $$;

-- private.appointment_conflict (depuis 20261129000010_calendar.sql)
create or replace function private.appointment_conflict(p_agent uuid, p_start timestamptz, p_end timestamptz, p_exclude uuid)
returns text language sql stable security definer set search_path = '' as $$
  select 'Conflit avec le rendez-vous ' || a.ref || ' (' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ')'
  from public.appointments a
  where p_agent is not null and a.host_agent_id = p_agent and a.status in ('prevu', 'confirme')
    and (p_exclude is null or a.id <> p_exclude) and tstzrange(a.starts_at, a.ends_at) && tstzrange(p_start, p_end)
  order by a.starts_at limit 1
$$;

-- private.sync_expected_visitor (depuis 20261129000010_calendar.sql)
create or replace function private.sync_expected_visitor()
returns trigger language plpgsql security definer set search_path = '' as $$
declare ev public.expected_visitors; v_new jsonb; v_status text; v_change text;
begin
  select * into ev from public.expected_visitors where appointment_id = new.id;
  if not new.expected_visitor and ev.id is null then return new; end if;
  v_status := case when new.status = 'annule' or not new.expected_visitor then 'annule'
                   when new.status = 'absent' then 'absent'
                   when ev.status = 'arrive' then 'arrive' else 'attendu' end;
  v_new := jsonb_build_object('visitor_last_name', new.visitor_last_name, 'visitor_first_name', new.visitor_first_name,
    'expected_at', new.starts_at, 'status', v_status, 'authorized_reason', new.reason,
    'host_name', (select first_name || ' ' || upper(last_name) from public.agents where id = new.host_agent_id),
    'service_name', (select name from public.services where id = new.service_id));
  if ev.id is null then
    insert into public.expected_visitors(appointment_id, visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id,
      organization, expected_at, host_name, service_name, authorized_reason, status)
    values (new.id, new.visitor_last_name, new.visitor_first_name, new.visitor_birth_date, new.visitor_discord_id, new.organization,
      new.starts_at, v_new ->> 'host_name', v_new ->> 'service_name', new.reason, v_status)
    returning * into ev;
    insert into public.expected_visitor_history(expected_visitor_id, change, after) values (ev.id, 'creation', v_new);
    perform private.notify_perm('security.visitors', 'securite', 'Visiteur attendu : ' || new.visitor_last_name || ' — '
      || to_char(new.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'), new.reason, '/securite/attendus', 'normal',
      'expected_visitors', ev.id::text, 'ev-new-' || ev.id);
  else
    v_change := case when v_status = 'annule' and ev.status <> 'annule' then 'annulation'
                     when new.starts_at is distinct from ev.expected_at then 'deplacement' else 'modification' end;
    if (to_jsonb(ev) - array['id', 'appointment_id', 'updated_at', 'visitor_birth_date', 'visitor_discord_id', 'organization']) @> v_new then
      return new;
    end if;
    insert into public.expected_visitor_history(expected_visitor_id, change, before, after)
    values (ev.id, v_change, to_jsonb(ev) - array['id', 'appointment_id'], v_new);
    update public.expected_visitors set visitor_last_name = new.visitor_last_name, visitor_first_name = new.visitor_first_name,
      visitor_birth_date = new.visitor_birth_date, visitor_discord_id = new.visitor_discord_id, organization = new.organization,
      expected_at = new.starts_at, host_name = v_new ->> 'host_name', service_name = v_new ->> 'service_name',
      authorized_reason = new.reason, status = v_status, updated_at = now()
    where id = ev.id;
    perform private.notify_perm('security.visitors', 'securite',
      case v_change when 'annulation' then 'Visite annulée : ' when 'deplacement' then 'Visite déplacée : ' else 'Visite modifiée : ' end
      || new.visitor_last_name || ' — ' || to_char(new.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'),
      null, '/securite/attendus', case when v_change = 'annulation' then 'high' else 'normal' end,
      'expected_visitors', ev.id::text, 'ev-' || v_change || '-' || ev.id || '-' || extract(epoch from now())::bigint);
  end if;
  return new;
end $$;

-- public.appointment_save (depuis 20261129000010_calendar.sql)
create or replace function public.appointment_save(p_id uuid, p_data jsonb, p_override_reason text default null, p_change_reason text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  old public.appointments; a public.appointments; v_start timestamptz := (p_data ->> 'starts_at')::timestamptz;
  v_dur int := coalesce((p_data ->> 'duration_minutes')::int, 30); v_host uuid := nullif(p_data ->> 'host_agent_id', '')::uuid;
  v_end timestamptz; v_problem text; v_conflict text; v_override boolean := false; v_id uuid;
begin
  perform private.require_perm('calendar.write');
  if v_start is null then raise exception 'Date et heure obligatoires' using errcode = '22023'; end if;
  if v_dur < 5 or v_dur > 720 then raise exception 'Durée invalide (5 à 720 minutes)' using errcode = '22023'; end if;
  v_end := v_start + make_interval(mins => v_dur);
  if p_id is not null then
    select * into old from public.appointments where id = p_id for update;
    if old.id is null then raise exception 'Rendez-vous introuvable' using errcode = 'P0002'; end if;
    if old.status in ('annule', 'termine', 'absent') then raise exception 'Un rendez-vous clôturé ne peut plus être modifié' using errcode = '22023'; end if;
    if coalesce(trim(p_change_reason), '') = '' then raise exception 'Motif de la modification obligatoire' using errcode = '22023'; end if;
  elsif v_start < now() - interval '1 hour' then
    raise exception 'Impossible de créer un rendez-vous dans le passé' using errcode = '22023';
  end if;
  -- Disponibilités et conflits (vérifiés si l'horaire ou l'agent change)
  if p_id is null or old.starts_at <> v_start or old.duration_minutes <> v_dur or old.host_agent_id is distinct from v_host then
    v_problem := private.availability_problem(v_host, v_start, v_end);
    v_conflict := private.appointment_conflict(v_host, v_start, v_end, p_id);
    if v_problem is not null or v_conflict is not null then
      if not private.has_perm('calendar.override') then
        raise exception '%', coalesce(v_conflict, v_problem) using errcode = '22023', hint = 'Une dérogation justifiée nécessite la permission calendar.override';
      end if;
      if coalesce(trim(p_override_reason), '') = '' then
        raise exception '% — une dérogation doit être justifiée', coalesce(v_conflict, v_problem) using errcode = '22023';
      end if;
      v_override := true;
    end if;
  end if;

  if p_id is null then
    insert into public.appointments(ref, visitor_last_name, visitor_first_name, visitor_birth_date, visitor_discord_id, organization, reason,
      starts_at, ends_at, duration_minutes, host_agent_id, service_id, notes, expected_visitor, override_reason, created_by)
    values (private.new_ref('RDV'), trim(p_data ->> 'visitor_last_name'), nullif(trim(p_data ->> 'visitor_first_name'), ''),
      nullif(p_data ->> 'visitor_birth_date', '')::date, nullif(p_data ->> 'visitor_discord_id', ''), nullif(trim(p_data ->> 'organization'), ''),
      trim(p_data ->> 'reason'), v_start, v_end, v_dur, v_host, nullif(p_data ->> 'service_id', '')::uuid, nullif(trim(p_data ->> 'notes'), ''),
      coalesce((p_data ->> 'expected_visitor')::boolean, false), case when v_override then p_override_reason end, auth.uid())
    returning * into a;
    insert into public.appointment_history(appointment_id, action, after, reason, actor_id, actor_name)
    values (a.id, 'creation', to_jsonb(a), null, auth.uid(), private.actor_name());
    perform private.notify_host(a, 'Nouveau rendez-vous : ' || a.visitor_last_name || ' le ' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'));
  else
    update public.appointments set visitor_last_name = trim(p_data ->> 'visitor_last_name'), visitor_first_name = nullif(trim(p_data ->> 'visitor_first_name'), ''),
      visitor_birth_date = nullif(p_data ->> 'visitor_birth_date', '')::date, visitor_discord_id = nullif(p_data ->> 'visitor_discord_id', ''),
      organization = nullif(trim(p_data ->> 'organization'), ''), reason = trim(p_data ->> 'reason'), starts_at = v_start, duration_minutes = v_dur,
      host_agent_id = v_host, service_id = nullif(p_data ->> 'service_id', '')::uuid, notes = nullif(trim(p_data ->> 'notes'), ''),
      expected_visitor = coalesce((p_data ->> 'expected_visitor')::boolean, false),
      override_reason = case when v_override then p_override_reason else override_reason end
    where id = p_id returning * into a;
    insert into public.appointment_history(appointment_id, action, before, after, reason, actor_id, actor_name)
    values (a.id, case when old.starts_at <> a.starts_at then 'deplacement' else 'modification' end, to_jsonb(old), to_jsonb(a), p_change_reason, auth.uid(), private.actor_name());
    perform private.notify_host(a, case when old.starts_at <> a.starts_at then 'Rendez-vous déplacé : ' else 'Rendez-vous modifié : ' end
      || a.visitor_last_name || ' le ' || to_char(a.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI'));
  end if;
  if v_override then
    insert into public.appointment_history(appointment_id, action, reason, actor_id, actor_name, after)
    values (a.id, 'derogation', p_override_reason, auth.uid(), private.actor_name(), jsonb_build_object('probleme', coalesce(v_conflict, v_problem)));
    perform private.audit('appointment_override', 'appointments', a.id::text, null, jsonb_build_object('probleme', coalesce(v_conflict, v_problem)), 'calendrier', p_override_reason);
  end if;
  perform private.audit(case when p_id is null then 'appointment_create' else 'appointment_update' end, 'appointments', a.id::text,
    case when p_id is not null then to_jsonb(old) end, to_jsonb(a), 'calendrier', p_change_reason);
  return a.id;
end $$;

-- public.hr_absence_decide (depuis 20261129000013_hr_absences_sanctions.sql)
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
  perform private.notify_agent(a.agent_id, 'rh', 'Votre absence du ' || to_char(a.starts_on, 'DD/MM/YYYY') || ' : ' || p_status, '/mon-espace');
end $$;

-- private.paris (depuis 20261130000015_notification_settings.sql)
create or replace function private.paris(p timestamptz) returns text language sql stable as $$ select to_char(p at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24"h"MI') $$;

-- private.ev_absence (depuis 20261130000015_notification_settings.sql)
create or replace function private.ev_absence() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.origin = 'agent' and current_setting('app.import', true) is distinct from 'on' then
    perform private.emit_event('absence_demandee', 'abs-' || new.id, jsonb_build_object('agent', (select first_name || ' ' || upper(last_name) from public.agents where id = new.agent_id),
      'du', to_char(new.starts_on, 'DD/MM/YYYY'), 'au', to_char(new.ends_on, 'DD/MM/YYYY')), null, null, '/rh/agents/' || new.agent_id);
  end if;
  return null;
end $$;

-- public.hr_absence_delete (depuis 20261130000021_absences_calendar.sql)
create or replace function public.hr_absence_delete(p_id uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.hr_absences; v_rh boolean := private.has_perm('rh.absences'); v_self boolean;
begin
  select * into a from public.hr_absences where id = p_id for update;
  if a.id is null or a.status = 'supprimee' then raise exception 'Absence introuvable ou déjà supprimée' using errcode = 'P0002'; end if;
  v_self := private.is_my_agent_id(a.agent_id);
  if not (v_rh or v_self) then raise exception 'Seuls l''agent concerné et la direction peuvent supprimer cette absence' using errcode = '42501'; end if;
  if a.origin = 'sanction' and not v_rh then
    raise exception 'Une absence liée à une sanction ne peut être supprimée que par la direction' using errcode = '42501';
  end if;
  update public.hr_absences set status = 'supprimee', deleted_at = now(), deleted_by = auth.uid(), deleted_by_name = private.actor_name(),
    delete_reason = nullif(trim(coalesce(p_reason, '')), '')
  where id = p_id;
  perform private.audit('absence_delete', 'hr_absences', p_id::text, to_jsonb(a), jsonb_build_object('status', 'supprimee'), 'rh', p_reason);
  if v_self and not v_rh then
    perform private.notify_perm('rh.absences', 'rh', (select first_name || ' ' || upper(last_name) from public.agents where id = a.agent_id)
      || ' a supprimé son absence du ' || to_char(a.starts_on, 'DD/MM/YYYY') || ' au ' || to_char(a.ends_on, 'DD/MM/YYYY'), p_reason,
      '/rh/agents/' || a.agent_id, 'normal', 'hr_absences', p_id::text, 'abs-del-' || p_id);
  elsif not v_self then
    perform private.notify_agent(a.agent_id, 'rh', 'Votre absence du ' || to_char(a.starts_on, 'DD/MM/YYYY') || ' au ' || to_char(a.ends_on, 'DD/MM/YYYY')
      || ' a été supprimée par la direction', '/mon-espace');
  end if;
end $$;
