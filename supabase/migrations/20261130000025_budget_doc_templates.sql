-- =============================================================================
-- 0025 — Bulletins du budget configurables depuis Administration →
-- Notifications Discord : textes du bulletin (titre, date, tampon, pied de
-- page…) avec balises, envoi ou non de l'image PNG avec le message, et test
-- qui produit un vrai bulletin d'exemple envoyé dans le salon du webhook.
-- =============================================================================
alter table public.notification_events
  add column document_template jsonb,
  add column attach_document boolean not null default true;
alter table public.budget_documents add column is_test boolean not null default false;

create or replace function private.is_document_event(p_code text) returns boolean language sql immutable as $$
  select p_code in ('budget_demande', 'budget_decision', 'budget_etat_paye')
$$;

-- Balises supplémentaires dans les messages Discord des bulletins.
update public.notification_events set variables = '{service,ref,objet,montant,urgence,demandeur,nature,mois,lien}' where code = 'budget_demande';
update public.notification_events set variables = '{service,ref,objet,montant,decision,accorde,demandeur,decideur,mois,lien}' where code = 'budget_decision';
update public.notification_events set variables = '{semaine,montant,agents,primes,verse_par,lien}' where code = 'budget_etat_paye';

drop function public.notification_events_list();
create function public.notification_events_list()
returns table (code text, category text, label text, description text, variables text[], default_template text, enabled boolean,
  has_webhook boolean, webhook_hint text, message_template text, mention_mode text, role_id text, updated_at timestamptz,
  has_document boolean, attach_document boolean, document_template jsonb)
language sql stable security definer set search_path = '' as $$
  select e.code, e.category, e.label, e.description, e.variables, e.default_template, e.enabled, e.webhook_url is not null,
    case when e.webhook_url is not null then '…' || right(e.webhook_url, 4) end, e.message_template, e.mention_mode, e.role_id, e.updated_at,
    private.is_document_event(e.code), e.attach_document, e.document_template
  from public.notification_events e where private.has_perm('discord.manage') order by e.sort_order
$$;
grant execute on function public.notification_events_list() to authenticated;

-- p_template : textes modifiés du bulletin (null ou {} = modèle par défaut).
create or replace function public.notification_event_document_save(p_code text, p_attach boolean, p_template jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.notification_events; k text; v jsonb; v_clean jsonb := '{}'::jsonb;
begin
  perform private.require_perm('discord.manage');
  select * into old from public.notification_events where code = p_code for update;
  if old.code is null then raise exception 'Événement inconnu' using errcode = 'P0002'; end if;
  if not private.is_document_event(p_code) then raise exception 'Cet événement n''a pas de bulletin' using errcode = '22023'; end if;
  if p_template is not null and jsonb_typeof(p_template) <> 'object' then raise exception 'Modèle de bulletin invalide' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(coalesce(p_template, '{}'::jsonb)) loop
    if k not in ('embleme', 'entete', 'titre', 'date', 'budget', 'tampon', 'tamponPartiel', 'tamponRefus', 'libelleMontant', 'pied', 'piedRefus') then
      raise exception 'Champ de bulletin inconnu : %', k using errcode = '22023';
    end if;
    if jsonb_typeof(v) <> 'string' then raise exception 'Texte attendu pour %', k using errcode = '22023'; end if;
    if length(v #>> '{}') > 400 then raise exception 'Texte trop long pour % (400 caractères maximum)', k using errcode = '22023'; end if;
    if trim(v #>> '{}') <> '' then v_clean := v_clean || jsonb_build_object(k, trim(v #>> '{}')); end if;
  end loop;
  update public.notification_events set attach_document = coalesce(p_attach, true),
    document_template = case when v_clean = '{}'::jsonb then null else v_clean end, updated_by = auth.uid(), updated_at = now()
  where code = p_code;
  perform private.audit('notification_document_save', 'notification_events', p_code,
    jsonb_build_object('attach', old.attach_document, 'template', old.document_template),
    jsonb_build_object('attach', coalesce(p_attach, true), 'template', nullif(v_clean, '{}'::jsonb)), 'discord');
end $$;
grant execute on function public.notification_event_document_save(text, boolean, jsonb) to authenticated;

-- Pour l'Edge Function budget-docs : modèles en vigueur par type de bulletin.
create or replace function public.budget_document_templates()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'demande', coalesce((select document_template from public.notification_events where code = 'budget_demande'), '{}'::jsonb),
    'decision', coalesce((select document_template from public.notification_events where code = 'budget_decision'), '{}'::jsonb),
    'etat_paye', coalesce((select document_template from public.notification_events where code = 'budget_etat_paye'), '{}'::jsonb))
$$;
revoke all on function public.budget_document_templates() from public, anon, authenticated;
grant execute on function public.budget_document_templates() to service_role;

-- Résultat du rendu : l'image est jointe au message si l'événement le prévoit.
create or replace function public.budget_document_result(p_id uuid, p_path text, p_error text)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.budget_documents; v_code text; v_vars jsonb; e public.notification_events; v text; v_att jsonb;
begin
  select * into d from public.budget_documents where id = p_id;
  if d.id is null then return; end if;
  if p_error is not null then
    update public.budget_documents set status = 'failed', error = left(p_error, 500) where id = p_id;
    return;
  end if;
  update public.budget_documents set status = 'generated', path = p_path, error = null, generated_at = now() where id = p_id;
  v_code := case d.kind when 'demande' then 'budget_demande' when 'decision' then 'budget_decision' else 'budget_etat_paye' end;
  select * into e from public.notification_events where code = v_code;
  v_att := case when coalesce(e.attach_document, true) then jsonb_build_object('bucket', 'budget-docs', 'path', p_path, 'name', d.ref || '.png') end;

  if d.is_test then
    v_vars := '{}'::jsonb;
    foreach v in array coalesce(e.variables, '{}') loop v_vars := v_vars || jsonb_build_object(v, '[' || v || ']'); end loop;
    perform private.budget_event(v_code, 'test-doc-' || d.id, null, '/', v_vars || jsonb_build_object('test', true), v_att);
    return;
  end if;

  v_vars := jsonb_build_object('ref', d.ref, 'objet', d.data ->> 'object',
    'montant', private.euro(coalesce((d.data ->> 'amount')::bigint, (d.data ->> 'total')::bigint, 0)),
    'accorde', private.euro(coalesce((d.data ->> 'amountGranted')::bigint, 0)),
    'urgence', case d.data ->> 'urgency' when 'urgente' then 'URGENTE' when 'prioritaire' then 'prioritaire' else 'normale' end,
    'decision', case d.data ->> 'status' when 'accordee' then 'accordée' when 'partielle' then 'accordée en partie' when 'refusee' then 'refusée' else '' end,
    'demandeur', coalesce(d.data ->> 'requester', ''), 'decideur', coalesce(d.data ->> 'decidedBy', ''),
    'nature', case d.data ->> 'nature' when 'equipement' then 'Équipement & moyens' when 'vehicule' then 'Véhicules' when 'salaires' then 'Salaires' else coalesce(d.data ->> 'nature', '') end,
    'mois', case when d.data ->> 'period' ~ '^[0-9]{4}-[0-9]{2}$' then (array['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'])[substr(d.data ->> 'period', 6, 2)::int] || ' ' || left(d.data ->> 'period', 4) else coalesce(d.data ->> 'period', '') end,
    'semaine', d.data ->> 'period', 'agents', d.data ->> 'agentsCount',
    'primes', private.euro(coalesce((d.data ->> 'primes')::bigint, 0)), 'verse_par', coalesce(d.data ->> 'paidBy', ''));
  perform private.budget_event(v_code, 'doc-' || d.id,
    case when d.kind in ('decision', 'etat_paye') then d.account_id end,
    case when d.request_id is not null then '/budget/demande/' || d.request_id else '/budget/compte/' || d.account_id end,
    v_vars, v_att);
end $$;
revoke all on function public.budget_document_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.budget_document_result(uuid, text, text) to service_role;

-- Test : pour un événement à bulletin, un bulletin d'exemple est produit puis
-- envoyé (avec l'image) dans le salon configuré ; sinon, message de test simple.
create or replace function public.notification_event_test(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; v_vars jsonb := '{}'::jsonb; v text;
begin
  perform private.require_perm('discord.manage');
  select * into e from public.notification_events where code = p_code;
  if e.code is null then raise exception 'Événement inconnu' using errcode = 'P0002'; end if;
  if private.is_document_event(p_code) then
    insert into public.budget_documents(ref, kind, data, is_test)
    values ('TEST-' || to_char(clock_timestamp() at time zone 'Europe/Paris', 'HH24MISS'),
      case p_code when 'budget_demande' then 'demande' when 'budget_decision' then 'decision' else 'etat_paye' end,
      jsonb_build_object('sample', true), true);
    return;
  end if;
  foreach v in array e.variables loop v_vars := v_vars || jsonb_build_object(v, '[' || v || ']'); end loop;
  insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload, mention_discord_id)
  values (p_code, 'test-' || p_code || '-' || extract(epoch from clock_timestamp())::text, 'person', 'Test : ' || e.label, '/',
    v_vars || jsonb_build_object('test', true), (select discord_id from public.profiles where id = auth.uid()));
end $$;
