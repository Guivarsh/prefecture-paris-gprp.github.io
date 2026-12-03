-- Déclaration non déposée à l'échéance : avis de retard en image (même présentation que le rappel),
-- tampon « MAJORATION » — la majoration automatique s'applique. Joint au message Discord « Déclaration manquante ».

alter table public.company_notices drop constraint if exists company_notices_kind_check;
alter table public.company_notices add constraint company_notices_kind_check check (kind in ('rappel', 'retard'));

create or replace function private.late_notice(p_company uuid, p_period text, p_deadline timestamptz, p_params jsonb, p_key text, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; c public.companies; v_ref text;
begin
  select * into e from public.notification_events where code = 'declaration_manquante';
  if e.code is not null and not e.enabled then return; end if;
  if e.mention_mode = 'role' then
    perform private.enqueue_discord('declaration_manquante', p_key, p_company, p_message, '/entreprise/' || p_company);
    return;
  end if;
  if exists (select 1 from public.company_notices where outbox_key = p_key) or exists (select 1 from public.discord_outbox where idempotency_key = p_key) then return; end if;
  select * into c from public.companies where id = p_company;
  v_ref := 'DR-' || replace(p_period, '-', '') || '-' || c.code;
  insert into public.company_notices(kind, ref, company_id, outbox_key, message, data)
  values ('retard', v_ref, p_company, p_key, p_message, jsonb_build_object(
    'kind', 'retard', 'ref', v_ref, 'company', c.name, 'period', p_period, 'deadline', p_deadline, 'issuedAt', now(),
    'majorationPct', coalesce((p_params ->> 'majoration')::numeric, 0), 'delaiJours', (p_params ->> 'delaiJours')::int,
    'lastPeriod', (select max(d.period) from public.tax_declarations d where d.company_id = p_company and d.status in ('submitted', 'validated'))));
end $$;

create or replace function private.notice_discord(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.company_notices; e public.notification_events; v_code text;
begin
  select * into n from public.company_notices where id = p_id;
  if n.id is null then return; end if;
  v_code := case n.kind when 'retard' then 'declaration_manquante' else 'rappel_echeance' end;
  select * into e from public.notification_events where code = v_code;
  if e.code is not null and not e.enabled then return; end if;
  -- Déclaration déposée entre-temps : plus besoin du message.
  if exists (select 1 from public.tax_declarations d where d.company_id = n.company_id and d.period = n.data ->> 'period' and d.status in ('submitted', 'validated')) then return; end if;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values (v_code, n.outbox_key, n.company_id, n.message, '/entreprise/' || n.company_id || '?onglet=declarations',
    jsonb_build_object('message', n.message, 'entreprise', n.data ->> 'company', 'ref', n.ref)
      || case when p_path is not null and coalesce(e.attach_document, true)
           then jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_path, 'name', n.ref || '.png')) else '{}'::jsonb end)
  on conflict (idempotency_key) do nothing;
end $$;

update public.notification_events set description = '2 h avant l''échéance (réglable dans les règles fiscales), avec le rappel en image (sauf en mention de rôle).'
where code = 'rappel_echeance';
update public.notification_events set description = 'Après l''échéance sans dépôt : avis de retard en image, majoration automatique (sauf en mention de rôle).'
where code = 'declaration_manquante';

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
  -- Rappel N heures avant l'échéance (2 h par défaut, soit 22h00 pour une échéance à 23h59).
  v_hour := greatest(1, least(48, coalesce((r.params -> 'rappelEcheance' ->> 'heuresAvant')::int, 2)));
  v_reminder := v_deadline - make_interval(hours => v_hour);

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
      perform private.reminder_notice(c.id, v_period, v_deadline, r.params, 'remind-' || c.id || '-' || v_period,
        'Rappel : plus que ' || v_hour || ' h pour déposer la déclaration ' || v_period || ' (échéance '
          || to_char(v_deadline at time zone 'Europe/Paris' - interval '1 minute', 'DD/MM/YYYY à HH24"h"MI') || ', heure de Paris).');
      perform private.notify_company(c.id, 'fiscalite', 'Rappel : échéance de déclaration ' || v_period, '/entreprise/' || c.id, 'high', 'remind-' || v_period);
      n_remind := n_remind + 1;
    end if;
    if p_now >= v_deadline then
      perform private.late_notice(c.id, v_period, v_deadline, r.params, 'missing-' || c.id || '-' || v_period,
        'La déclaration ' || v_period || ' n''a pas été déposée avant la date limite : '
          || case when coalesce((r.params ->> 'majoration')::numeric, 0) > 0
               then 'la majoration automatique de ' || trim(to_char((r.params ->> 'majoration')::numeric, 'FM999990.##')) || ' % s''applique au montant dû.'
               else 'elle est signalée comme manquante.' end
          || ' Déposez-la sans attendre.');
      perform private.notify_company(c.id, 'fiscalite', 'Déclaration ' || v_period || ' manquante', '/entreprise/' || c.id, 'urgent', 'missing-' || v_period);
      perform private.notify_perm('finance.declarations', 'fiscalite', 'Déclaration manquante : ' || c.name || ' (' || v_period || ')',
        null, '/entreprise/' || c.id, 'normal', 'companies', c.id::text, 'missing-' || c.id || '-' || v_period);
      n_missing := n_missing + 1;
    end if;
  end loop;
  return jsonb_build_object('period', v_period, 'opened', n_open, 'reminded', n_remind, 'missing', n_missing);
end $$;
