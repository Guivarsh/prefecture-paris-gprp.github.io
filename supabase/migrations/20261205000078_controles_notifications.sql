-- =============================================================================
-- 0078 — Notifications des contrôles fiscaux, en image comme l'avis d'imposition.
-- Trois événements Discord (catégorie Entreprises) : ouverture (avis de contrôle),
-- convocation, clôture (conclusion, redressement). L'image est produite par
-- l'Edge Function budget-docs (public.control_notices_pending), puis jointe au
-- message envoyé à l'entreprise. En mention de rôle, message texte seul.
-- =============================================================================

alter table public.company_notices drop constraint if exists company_notices_kind_check;
alter table public.company_notices add constraint company_notices_kind_check check (kind in ('rappel', 'retard', 'controle'));

-- Mêmes réglages d'envoi que l'avis d'imposition (salon, mention, activation).
insert into public.notification_events(code, category, label, description, variables, default_template, enabled, webhook_url, mention_mode, role_id, sort_order, attach_document)
select v.code, 'Entreprises', v.label, v.description, array['entreprise', 'message', 'ref', 'lien'], '{mention} **{entreprise}** — {message}\n{lien}',
  coalesce(b.enabled, true), b.webhook_url, coalesce(b.mention_mode, 'destinataire'), b.role_id, v.sort_order, true
from (values
  ('controle_ouvert', 'Contrôle fiscal ouvert', 'À l''ouverture d''un contrôle (ciblage ou tirage au sort), avec l''avis de contrôle en image.', 21),
  ('controle_convocation', 'Convocation à un contrôle fiscal', 'À chaque convocation (date et lieu), avec la convocation en image.', 22),
  ('controle_clos', 'Contrôle fiscal clos', 'À la clôture : conclusion (conforme, redressement, sanction) et rapport, en image.', 23)
) as v(code, label, description, sort_order)
left join public.notification_events b on b.code = 'bulletin_emis'
on conflict (code) do nothing;

-- Instantané du contrôle → image + message Discord de l'entreprise.
create or replace function private.control_notice(p_control uuid, p_stage text, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; c public.companies; e public.notification_events; v_code text; v_msg text;
begin
  select * into t from public.tax_controls where id = p_control;
  if t.id is null then return; end if;
  select * into c from public.companies where id = t.company_id;
  v_code := case p_stage when 'ouverture' then 'controle_ouvert' when 'convocation' then 'controle_convocation' else 'controle_clos' end;
  v_msg := case p_stage
    when 'ouverture' then 'Les Finances publiques ouvrent un contrôle fiscal de votre entreprise (' || t.ref || '). Une convocation suivra : préparez vos justificatifs.'
    when 'convocation' then 'Contrôle fiscal ' || t.ref || ' : convocation le ' || to_char(t.convocation_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24"h"MI')
      || coalesce(' — ' || t.convocation_place, '') || ' (heure de Paris). Munissez-vous de vos justificatifs.'
    else 'Contrôle fiscal ' || t.ref || ' clos : ' || case t.conclusion when 'conforme' then 'situation conforme.'
      when 'redressement' then 'redressement de ' || private.euro(t.adjustment) || ' à régler.' else 'sanction.' end end;
  select * into e from public.notification_events where code = v_code;
  if e.code is not null and not e.enabled then return; end if;
  if e.mention_mode = 'role' then
    perform private.enqueue_discord(v_code, p_key, t.company_id, v_msg, '/entreprise/' || t.company_id || '?onglet=controles');
    return;
  end if;
  if exists (select 1 from public.company_notices where outbox_key = p_key) or exists (select 1 from public.discord_outbox where idempotency_key = p_key) then return; end if;
  insert into public.company_notices(kind, ref, company_id, outbox_key, message, data)
  values ('controle', t.ref, t.company_id, p_key, v_msg, jsonb_build_object(
    'kind', 'controle', 'stage', p_stage, 'ref', t.ref, 'controlRef', t.ref, 'company', c.name, 'issuedAt', now(), 'openedAt', t.opened_at,
    'origin', t.origin, 'reason', t.reason, 'periods', t.periods, 'controller', t.controller_name,
    'convocationAt', t.convocation_at, 'convocationPlace', t.convocation_place,
    'conclusion', t.conclusion, 'adjustment', t.adjustment, 'findings', case when p_stage = 'cloture' then t.findings end));
end $$;

create or replace function private.notice_discord(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare n public.company_notices; e public.notification_events; v_code text;
begin
  select * into n from public.company_notices where id = p_id;
  if n.id is null then return; end if;
  v_code := case n.kind when 'retard' then 'declaration_manquante' when 'rappel' then 'rappel_echeance'
    else case n.data ->> 'stage' when 'ouverture' then 'controle_ouvert' when 'convocation' then 'controle_convocation' else 'controle_clos' end end;
  select * into e from public.notification_events where code = v_code;
  if e.code is not null and not e.enabled then return; end if;
  -- Déclaration déposée entre-temps : plus besoin du rappel.
  if n.kind <> 'controle' and exists (select 1 from public.tax_declarations d where d.company_id = n.company_id and d.period = n.data ->> 'period' and d.status in ('submitted', 'validated')) then return; end if;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values (v_code, n.outbox_key, n.company_id, n.message, '/entreprise/' || n.company_id || case when n.kind = 'controle' then '?onglet=controles' else '?onglet=declarations' end,
    jsonb_build_object('message', n.message, 'entreprise', n.data ->> 'company', 'ref', n.ref)
      || case when p_path is not null and coalesce(e.attach_document, true)
           then jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_path, 'name', n.ref || '-' || coalesce(n.data ->> 'stage', n.kind) || '.png')) else '{}'::jsonb end)
  on conflict (idempotency_key) do nothing;
end $$;

-- Les rappels d'un côté, les contrôles de l'autre : une ancienne version de l'Edge Function ne
-- dessine jamais un contrôle comme un rappel.
create or replace function public.company_notices_pending(p_limit int default 5)
returns setof public.company_notices language plpgsql security definer set search_path = '' as $$
begin
  return query update public.company_notices n set attempts = n.attempts + 1
  where n.id in (select id from public.company_notices where kind <> 'controle' and (status = 'pending' or (status = 'failed' and attempts < 3))
                 order by created_at limit p_limit for update skip locked)
  returning n.*;
end $$;

create or replace function public.control_notices_pending(p_limit int default 5)
returns setof public.company_notices language plpgsql security definer set search_path = '' as $$
begin
  return query update public.company_notices n set attempts = n.attempts + 1
  where n.id in (select id from public.company_notices where kind = 'controle' and (status = 'pending' or (status = 'failed' and attempts < 3))
                 order by created_at limit p_limit for update skip locked)
  returning n.*;
end $$;
revoke all on function public.company_notices_pending(int), public.control_notices_pending(int) from public, anon, authenticated;
grant execute on function public.company_notices_pending(int), public.control_notices_pending(int) to service_role;

-- Message de test avec image d'exemple (Administration → Notifications Discord).
create or replace function public.notification_test_image_kind(p_code text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_perm('discord.manage');
  if not exists (select 1 from public.notification_events where code = p_code) then
    raise exception 'Événement inconnu' using errcode = 'P0002';
  end if;
  return case p_code when 'bulletin_emis' then 'avis' when 'rappel_echeance' then 'rappel' when 'declaration_manquante' then 'retard'
    when 'controle_ouvert' then 'controle:ouverture' when 'controle_convocation' then 'controle:convocation' when 'controle_clos' then 'controle:cloture' end;
end $$;

-- Contrôles : envoi à l'ouverture (si « Notifier l'entreprise » est coché), à la convocation et à la clôture.
drop function if exists public.tax_control_open(uuid, text, text, text);
drop function if exists public.tax_control_draw(int, int);
create or replace function public.tax_control_open(p_company uuid, p_origin text, p_reason text, p_periods text, p_notify boolean default true)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text;
begin
  perform private.require_perm('finance.controls');
  if not exists (select 1 from public.companies where id = p_company) then raise exception 'Entreprise introuvable' using errcode = 'P0002'; end if;
  if exists (select 1 from public.tax_controls where company_id = p_company and status <> 'clos') then raise exception 'Un contrôle est déjà en cours pour cette entreprise' using errcode = '22023'; end if;
  insert into public.tax_controls(ref, company_id, origin, reason, periods, controller_name)
  values (private.new_ref('CTRL'), p_company, coalesce(p_origin, 'ciblage'), nullif(trim(coalesce(p_reason, '')), ''), nullif(trim(coalesce(p_periods, '')), ''), private.actor_name())
  returning id, ref into v_id, v_ref;
  if coalesce(p_notify, true) then
    perform private.notify_company(p_company, 'fiscalite', 'Contrôle fiscal ' || v_ref || ' ouvert', '/entreprise/' || p_company || '?onglet=controles', 'high', 'ctrl-open-' || v_id);
    perform private.control_notice(v_id, 'ouverture', 'ctrl-open-' || v_id);
  end if;
  perform private.audit('tax_control_open', 'tax_controls', v_id::text, null, jsonb_build_object('company', p_company, 'origin', p_origin, 'notify', coalesce(p_notify, true)), 'fiscalite', p_reason);
  return v_id;
end $$;

create or replace function public.tax_control_draw(p_count int, p_weeks int default 8, p_notify boolean default true)
returns int language plpgsql security definer set search_path = '' as $$
declare c record; n int := 0;
begin
  perform private.require_perm('finance.controls');
  if p_count not between 1 and 20 then raise exception 'Entre 1 et 20 entreprises' using errcode = '22023'; end if;
  for c in select co.id from public.companies co
    where co.active and not exists (select 1 from public.tax_controls t where t.company_id = co.id and (t.status <> 'clos' or t.opened_at > now() - make_interval(weeks => coalesce(p_weeks, 8))))
    order by random() limit p_count loop
    perform public.tax_control_open(c.id, 'tirage', 'Tirage au sort', null, p_notify);
    n := n + 1;
  end loop;
  return n;
end $$;
revoke all on function public.tax_control_open(uuid, text, text, text, boolean), public.tax_control_draw(int, int, boolean) from public, anon;
grant execute on function public.tax_control_open(uuid, text, text, text, boolean), public.tax_control_draw(int, int, boolean) to authenticated;

create or replace function public.tax_control_convoke(p_id uuid, p_at timestamptz, p_place text, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; v_key text;
begin
  perform private.require_perm('finance.controls');
  if p_at is null then raise exception 'Date de convocation obligatoire' using errcode = '22023'; end if;
  update public.tax_controls set status = 'convoque', convocation_at = p_at, convocation_place = nullif(trim(coalesce(p_place, '')), '') where id = p_id and status <> 'clos' returning * into t;
  if t.id is null then raise exception 'Contrôle introuvable ou clos' using errcode = 'P0002'; end if;
  v_key := 'ctrl-conv-' || t.id || '-' || extract(epoch from p_at)::bigint;
  perform private.notify_company(t.company_id, 'fiscalite', 'Contrôle fiscal ' || t.ref || ' : convocation le ' || to_char(p_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24:MI')
    || coalesce(' — ' || nullif(trim(coalesce(p_place, '')), ''), ''), '/entreprise/' || t.company_id || '?onglet=controles', 'high', v_key);
  perform private.control_notice(t.id, 'convocation', v_key);
  perform private.audit('tax_control_convoke', 'tax_controls', p_id::text, null, jsonb_build_object('at', p_at), 'fiscalite', p_note);
end $$;

create or replace function public.tax_control_close(p_id uuid, p_conclusion text, p_findings text, p_adjustment bigint)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; v_pen uuid;
begin
  perform private.require_perm('finance.controls');
  select * into t from public.tax_controls where id = p_id for update;
  if t.id is null or t.status = 'clos' then raise exception 'Contrôle introuvable ou déjà clos' using errcode = 'P0002'; end if;
  if p_conclusion not in ('conforme', 'redressement', 'sanction') then raise exception 'Conclusion invalide' using errcode = '22023'; end if;
  if coalesce(trim(p_findings), '') = '' then raise exception 'Rapport de contrôle obligatoire' using errcode = '22023'; end if;
  if p_conclusion = 'redressement' and coalesce(p_adjustment, 0) <= 0 then raise exception 'Montant du redressement obligatoire' using errcode = '22023'; end if;
  if coalesce(p_adjustment, 0) > 0 then
    insert into public.company_penalties(company_id, kind, amount, reason, created_by)
    values (t.company_id, 'redressement', p_adjustment, 'Redressement — contrôle fiscal ' || t.ref, auth.uid()) returning id into v_pen;
  end if;
  update public.tax_controls set status = 'clos', conclusion = p_conclusion, findings = trim(p_findings), adjustment = nullif(coalesce(p_adjustment, 0), 0),
    penalty_id = v_pen, closed_at = now() where id = p_id;
  perform private.notify_company(t.company_id, 'fiscalite', 'Contrôle fiscal ' || t.ref || ' clos : ' || case p_conclusion when 'conforme' then 'situation conforme'
    when 'redressement' then 'redressement de ' || private.euro(p_adjustment) else 'sanction' end, '/entreprise/' || t.company_id || '?onglet=controles', 'high', 'ctrl-close-' || t.id);
  perform private.control_notice(t.id, 'cloture', 'ctrl-close-' || t.id);
  perform private.audit('tax_control_close', 'tax_controls', p_id::text, null, jsonb_build_object('conclusion', p_conclusion, 'adjustment', p_adjustment), 'fiscalite');
end $$;
