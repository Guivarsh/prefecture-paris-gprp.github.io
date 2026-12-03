-- Rappel de déclaration en image (même présentation que l'avis d'imposition) : produit par
-- l'Edge Function budget-docs et joint au message Discord « Rappel d'échéance ».
-- En mode « rôle » (un seul message groupé pour toutes les entreprises), le rappel reste un texte.

create table if not exists public.company_notices (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('rappel')),
  ref text not null,
  company_id uuid not null references public.companies(id),
  outbox_key text not null unique,
  message text not null,
  data jsonb not null,
  status text not null default 'pending' check (status in ('pending', 'generated', 'failed')),
  attempts int not null default 0,
  path text,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists company_notices_pending_idx on public.company_notices(status, created_at);
alter table public.company_notices enable row level security;
revoke all on public.company_notices from anon, authenticated;
grant select on public.company_notices to authenticated;
create policy company_notices_read on public.company_notices for select to authenticated using (private.can_read_company(company_id));

create or replace function private.reminder_notice(p_company uuid, p_period text, p_deadline timestamptz, p_params jsonb, p_key text, p_message text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; c public.companies;
begin
  select * into e from public.notification_events where code = 'rappel_echeance';
  if e.code is not null and not e.enabled then return; end if;
  if e.mention_mode = 'role' then
    perform private.enqueue_discord('rappel_echeance', p_key, p_company, p_message, '/entreprise/' || p_company);
    return;
  end if;
  if exists (select 1 from public.company_notices where outbox_key = p_key) or exists (select 1 from public.discord_outbox where idempotency_key = p_key) then return; end if;
  select * into c from public.companies where id = p_company;
  insert into public.company_notices(kind, ref, company_id, outbox_key, message, data)
  values ('rappel', 'RD-' || replace(p_period, '-', '') || '-' || c.code, p_company, p_key, p_message, jsonb_build_object(
    'ref', 'RD-' || replace(p_period, '-', '') || '-' || c.code, 'company', c.name, 'period', p_period, 'deadline', p_deadline, 'issuedAt', now(),
    'majorationPct', coalesce((p_params ->> 'majoration')::numeric, 0), 'delaiJours', (p_params ->> 'delaiJours')::int,
    'lastPeriod', (select max(d.period) from public.tax_declarations d where d.company_id = p_company and d.status in ('submitted', 'validated'))));
end $$;

create or replace function private.notice_discord(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.company_notices; e public.notification_events;
begin
  select * into n from public.company_notices where id = p_id;
  select * into e from public.notification_events where code = 'rappel_echeance';
  if n.id is null or (e.code is not null and not e.enabled) then return; end if;
  -- Déclaration déposée entre-temps : plus besoin de rappel.
  if exists (select 1 from public.tax_declarations d where d.company_id = n.company_id and d.period = n.data ->> 'period' and d.status in ('submitted', 'validated')) then return; end if;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values ('rappel_echeance', n.outbox_key, n.company_id, n.message, '/entreprise/' || n.company_id || '?onglet=declarations',
    jsonb_build_object('message', n.message, 'entreprise', n.data ->> 'company', 'ref', n.ref)
      || case when p_path is not null and coalesce(e.attach_document, true)
           then jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_path, 'name', n.ref || '.png')) else '{}'::jsonb end)
  on conflict (idempotency_key) do nothing;
end $$;

create or replace function public.company_notices_pending(p_limit int default 5)
returns setof public.company_notices language plpgsql security definer set search_path = '' as $$
begin
  return query update public.company_notices n set attempts = n.attempts + 1
  where n.id in (select id from public.company_notices where status = 'pending' or (status = 'failed' and attempts < 3)
                 order by created_at limit p_limit for update skip locked)
  returning n.*;
end $$;

create or replace function public.company_notice_result(p_id uuid, p_path text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.company_notices;
begin
  select * into n from public.company_notices where id = p_id;
  if n.id is null then return; end if;
  if p_error is not null then
    update public.company_notices set status = 'failed', error = left(p_error, 500) where id = p_id;
    if n.attempts >= 3 then perform private.notice_discord(n.id, null); end if;  -- sans image après 3 échecs
    return;
  end if;
  update public.company_notices set status = 'generated', path = p_path, error = null where id = p_id;
  perform private.notice_discord(n.id, p_path);
end $$;
revoke all on function public.company_notices_pending(int), public.company_notice_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.company_notices_pending(int), public.company_notice_result(uuid, text, text) to service_role;

update public.notification_events set description = 'La veille de l''échéance, à l''heure configurée dans les règles fiscales, avec le rappel en image (sauf en mention de rôle).'
where code = 'rappel_echeance';

-- public.fiscal_tick (depuis 20261130000027_dates_fr.sql) : le rappel passe par private.reminder_notice.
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
      perform private.reminder_notice(c.id, v_period, v_deadline, r.params, 'remind-' || c.id || '-' || v_period,
        'Rappel : la déclaration ' || v_period || ' doit être déposée avant ce soir 23h59 (heure de Paris).');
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
