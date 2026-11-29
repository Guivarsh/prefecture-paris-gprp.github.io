-- =============================================================================
-- 0015 — Notifications Discord configurables par événement : activation,
-- webhook dédié (ou bot), message personnalisé avec variables, mention.
-- Les URL de webhook sont des secrets : jamais renvoyées au navigateur.
-- =============================================================================
create table public.notification_events (
  code text primary key check (code ~ '^[a-z_]+$'),
  category text not null,
  label text not null,
  description text not null,
  variables text[] not null default '{}',
  default_template text not null,
  enabled boolean not null default false,
  webhook_url text check (webhook_url is null or webhook_url ~ '^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,200}$'),
  message_template text check (message_template is null or length(message_template) <= 1500),
  mention_mode text not null default 'destinataire' check (mention_mode in ('aucune', 'destinataire', 'role')),
  role_id text check (role_id is null or role_id ~ '^[0-9]{5,25}$'),
  sort_order int not null default 0,
  updated_by uuid references public.profiles(id),
  updated_at timestamptz not null default now(),
  check (mention_mode <> 'role' or role_id is not null)
);

insert into public.notification_events(code, category, label, description, variables, default_template, enabled, mention_mode, sort_order) values
 ('periode_ouverte', 'Entreprises', 'Ouverture de la période de déclaration', 'Chaque lundi, aux entreprises qui n''ont pas encore déclaré.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 10),
 ('rappel_echeance', 'Entreprises', 'Rappel d''échéance', 'La veille de l''échéance, à l''heure configurée dans les règles fiscales.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 11),
 ('declaration_manquante', 'Entreprises', 'Déclaration manquante', 'Après l''échéance, si rien n''a été déposé.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 12),
 ('penalite_retard', 'Entreprises', 'Majoration de retard appliquée', 'Dépôt après l''échéance.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 13),
 ('bulletin_emis', 'Entreprises', 'Bulletin d''imposition émis', 'Après validation d''une déclaration.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 14),
 ('declaration_rejetee', 'Entreprises', 'Déclaration rejetée', 'Rejet motivé par les Finances publiques.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 15),
 ('paiement_confirme', 'Entreprises', 'Paiement confirmé', 'Enregistrement d''un paiement.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 16),
 ('penalite', 'Entreprises', 'Pénalité enregistrée', 'Pénalité décidée manuellement.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 17),
 ('sanction', 'Entreprises', 'Décision administrative', 'Amende, avertissement, contrôle, litige.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 18),
 ('fermeture', 'Entreprises', 'Fermeture administrative', 'Prononcé d''une fermeture.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 19),
 ('levee_fermeture', 'Entreprises', 'Levée de fermeture', 'Levée d''une fermeture administrative.', '{entreprise,message,lien}', '{mention} **{entreprise}** — {message}\n{lien}', true, 'destinataire', 20),
 ('declaration_deposee', 'Finances publiques', 'Nouvelle déclaration déposée', 'Pour les agents qui traitent les déclarations.', '{entreprise,periode,lien}', '{mention} Nouvelle déclaration de **{entreprise}** pour {periode}.\n{lien}', false, 'aucune', 30),
 ('message_nouveau', 'Messagerie', 'Nouveau message', 'À chaque destinataire d''un message (contenu jamais publié).', '{auteur,conversation,lien}', '{mention} Nouveau message de {auteur} ({conversation}).\n{lien}', false, 'destinataire', 40),
 ('rdv_cree', 'Calendrier', 'Nouveau rendez-vous', 'À l''agent destinataire.', '{visiteur,date,motif,lien}', '{mention} Nouveau rendez-vous : {visiteur} le {date} — {motif}.\n{lien}', false, 'destinataire', 50),
 ('rdv_modifie', 'Calendrier', 'Rendez-vous déplacé ou annulé', 'À l''agent destinataire.', '{visiteur,date,changement,lien}', '{mention} Rendez-vous {changement} : {visiteur} ({date}).\n{lien}', false, 'destinataire', 51),
 ('visiteur_attendu', 'Sécurité', 'Visiteur attendu', 'Transmission d''un visiteur attendu à la Sécurité.', '{visiteur,date,agent,motif,lien}', '{mention} Visiteur attendu : {visiteur} le {date} pour {agent} — {motif}.\n{lien}', false, 'aucune', 60),
 ('visiteur_arrive', 'Sécurité', 'Visiteur arrivé', 'À l''agent qui reçoit le visiteur.', '{visiteur,heure,motif,lien}', '{mention} Votre visiteur {visiteur} est arrivé à {heure} ({motif}).\n{lien}', false, 'destinataire', 61),
 ('alerte_securite', 'Sécurité', 'Personne signalée ou correspondance à vérifier', 'Aux agents habilités (aucune donnée personnelle publiée).', '{niveau,ref,lien}', '{mention} {niveau} à l''accueil (entrée {ref}). Consultez le registre.\n{lien}', false, 'aucune', 62),
 ('contrat_a_signer', 'Ressources humaines', 'Contrat à signer', 'À l''agent destinataire du contrat.', '{ref,lien}', '{mention} Un document ({ref}) vous attend : lisez-le et signez-le dans votre espace.\n{lien}', false, 'destinataire', 70),
 ('contrat_finalise', 'Ressources humaines', 'Contrat finalisé', 'À l''agent, après la contre-signature.', '{ref,lien}', '{mention} Votre contrat {ref} est finalisé.\n{lien}', false, 'destinataire', 71),
 ('bulletin_paie', 'Paie', 'Bulletin de paie disponible', 'À l''agent (aucun montant publié).', '{periode,lien}', '{mention} Votre bulletin de paie {periode} est disponible.\n{lien}', false, 'destinataire', 80),
 ('absence_demandee', 'Ressources humaines', 'Demande d''absence', 'Aux RH, quand un agent demande une absence.', '{agent,du,au,lien}', '{mention} Demande d''absence de {agent} du {du} au {au}.\n{lien}', false, 'aucune', 72),
 ('decision_rh', 'Ressources humaines', 'Décision RH notifiée', 'À l''agent concerné (aucun détail publié).', '{ref,lien}', '{mention} Une décision RH ({ref}) vous a été notifiée.\n{lien}', false, 'destinataire', 73);

-- File : variables et destinataire de la notification.
alter table public.discord_outbox add column payload jsonb not null default '{}'::jsonb, add column mention_discord_id text;
alter table public.discord_outbox drop constraint discord_outbox_target_check;
alter table public.discord_outbox add constraint discord_outbox_target_check check (target in ('company_leader', 'channel', 'person', 'role'));

-- Émission d'un événement (ignoré s'il est désactivé). Le message est rendu à l'envoi,
-- avec le modèle en vigueur à ce moment-là.
create or replace function private.emit_event(p_code text, p_key text, p_vars jsonb, p_mention text, p_company uuid default null, p_link text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events;
begin
  select * into e from public.notification_events where code = p_code;
  if e.code is null or not e.enabled then return; end if;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, target, message, link, payload, mention_discord_id)
  values (p_code, p_key, p_company, case when p_company is not null then 'company_leader' when p_mention is not null then 'person' else 'role' end,
    coalesce(p_vars ->> 'message', e.label), p_link, coalesce(p_vars, '{}'::jsonb), p_mention)
  on conflict (idempotency_key) do nothing;
end $$;

-- Les événements d'entreprise existants passent par la même configuration.
create or replace function private.enqueue_discord(p_event text, p_key text, p_company uuid, p_message text, p_link text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.notification_events where code = p_event and not enabled) then return; end if;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values (p_event, p_key, p_company, p_message, p_link,
    jsonb_build_object('message', p_message, 'entreprise', (select name from public.companies where id = p_company)))
  on conflict (idempotency_key) do nothing;
end $$;

create or replace function private.discord_of_agent(p_agent uuid)
returns text language sql stable security definer set search_path = '' as $$ select discord_id from public.agents where id = p_agent $$;
create or replace function private.paris(p timestamptz) returns text language sql stable as $$ select to_char(p at time zone 'Europe/Paris', 'DD/MM à HH24"h"MI') $$;

-- -----------------------------------------------------------------------------
-- Déclencheurs des événements internes
-- -----------------------------------------------------------------------------
create or replace function private.ev_message() returns trigger language plpgsql security definer set search_path = '' as $$
declare r uuid; v_title text;
begin
  select coalesce(title, 'message direct') into v_title from public.conversations where id = new.conversation_id;
  for r in select * from private.conversation_recipients(new.conversation_id) loop
    if r is distinct from new.author_id then
      perform private.emit_event('message_nouveau', 'msg-' || new.id || '-' || r, jsonb_build_object('auteur', new.author_name, 'conversation', v_title),
        (select discord_id from public.profiles where id = r), null, '/messagerie/' || new.conversation_id);
    end if;
  end loop;
  return null;
end $$;
create trigger ev_messages after insert on public.messages for each row execute function private.ev_message();

create or replace function private.ev_appointment() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform private.emit_event('rdv_cree', 'rdv-' || new.id, jsonb_build_object('visiteur', coalesce(new.visitor_first_name || ' ', '') || new.visitor_last_name,
      'date', private.paris(new.starts_at), 'motif', new.reason), private.discord_of_agent(new.host_agent_id), null, '/calendrier?rdv=' || new.id);
  elsif new.status = 'annule' and old.status <> 'annule' or new.starts_at <> old.starts_at then
    perform private.emit_event('rdv_modifie', 'rdv-' || new.id || '-' || extract(epoch from now())::bigint,
      jsonb_build_object('visiteur', coalesce(new.visitor_first_name || ' ', '') || new.visitor_last_name, 'date', private.paris(new.starts_at),
        'changement', case when new.status = 'annule' then 'annulé' else 'déplacé' end), private.discord_of_agent(new.host_agent_id), null, '/calendrier?rdv=' || new.id);
  end if;
  return null;
end $$;
create trigger ev_appointments after insert or update on public.appointments for each row execute function private.ev_appointment();

create or replace function private.ev_expected() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  perform private.emit_event('visiteur_attendu', 'ev-' || new.id, jsonb_build_object('visiteur', coalesce(new.visitor_first_name || ' ', '') || new.visitor_last_name,
    'date', private.paris(new.expected_at), 'agent', coalesce(new.host_name, new.service_name, '—'), 'motif', new.authorized_reason), null, null, '/securite/attendus');
  return null;
end $$;
create trigger ev_expected_visitors after insert on public.expected_visitors for each row execute function private.ev_expected();

create or replace function private.ev_visit() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_host uuid;
begin
  if tg_op = 'INSERT' then
    v_host := coalesce(new.requested_agent_id, (select host_agent_id from public.appointments where id = new.appointment_id));
    if v_host is not null then
      perform private.emit_event('visiteur_arrive', 'arrive-' || new.id, jsonb_build_object('visiteur', coalesce(new.first_name || ' ', '') || new.last_name,
        'heure', to_char(new.arrived_at at time zone 'Europe/Paris', 'HH24"h"MI'), 'motif', new.reason), private.discord_of_agent(v_host), null, '/calendrier');
    end if;
  end if;
  if new.match_status in ('confirme', 'a_verifier') and (tg_op = 'INSERT' or old.match_status is distinct from new.match_status) then
    perform private.emit_event('alerte_securite', 'alerte-' || new.id || '-' || new.match_status,
      jsonb_build_object('niveau', case when new.match_status = 'confirme' then 'ALERTE ROUGE — personne signalée' else 'Correspondance à vérifier' end, 'ref', new.ref),
      null, null, '/securite/registre?visite=' || new.id);
  end if;
  return null;
end $$;
create trigger ev_visits after insert or update of match_status on public.visits for each row execute function private.ev_visit();

create or replace function private.ev_contract() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.status = 'a_signer' and (tg_op = 'INSERT' or old.status <> 'a_signer' or new.current_version <> old.current_version) then
    perform private.emit_event('contrat_a_signer', 'contrat-' || new.id || '-v' || new.current_version, jsonb_build_object('ref', new.ref),
      private.discord_of_agent(new.agent_id), null, '/mes-contrats/' || new.id);
  elsif new.status = 'signe' and tg_op = 'UPDATE' and old.status <> 'signe' then
    perform private.emit_event('contrat_finalise', 'contrat-signe-' || new.id, jsonb_build_object('ref', new.ref), private.discord_of_agent(new.agent_id), null, '/mes-contrats/' || new.id);
  end if;
  return null;
end $$;
create trigger ev_contracts after insert or update on public.contracts for each row execute function private.ev_contract();

create or replace function private.ev_payslip() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('app.import', true) = 'on' then return null; end if;
  perform private.emit_event('bulletin_paie', 'paie-' || new.id, jsonb_build_object('periode', new.period), private.discord_of_agent(new.agent_id), null, '/mes-bulletins');
  return null;
end $$;
create trigger ev_payslips after insert on public.payslips for each row execute function private.ev_payslip();

create or replace function private.ev_absence() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.origin = 'agent' and current_setting('app.import', true) is distinct from 'on' then
    perform private.emit_event('absence_demandee', 'abs-' || new.id, jsonb_build_object('agent', (select first_name || ' ' || upper(last_name) from public.agents where id = new.agent_id),
      'du', to_char(new.starts_on, 'DD/MM'), 'au', to_char(new.ends_on, 'DD/MM')), null, null, '/rh/agents/' || new.agent_id);
  end if;
  return null;
end $$;
create trigger ev_absences after insert on public.hr_absences for each row execute function private.ev_absence();

create or replace function private.ev_hr_sanction() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('app.import', true) is distinct from 'on' then
    perform private.emit_event('decision_rh', 'sd-' || new.id, jsonb_build_object('ref', new.ref), private.discord_of_agent(new.agent_id), null, '/mon-espace');
  end if;
  return null;
end $$;
create trigger ev_hr_sanctions after insert on public.hr_sanctions for each row execute function private.ev_hr_sanction();

create or replace function private.ev_declaration() returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('app.import', true) is distinct from 'on' then
    perform private.emit_event('declaration_deposee', 'decl-' || new.id, jsonb_build_object('entreprise', (select name from public.companies where id = new.company_id),
      'periode', new.period), null, null, '/fiscalite/declarations');
  end if;
  return null;
end $$;
create trigger ev_declarations after insert on public.tax_declarations for each row execute function private.ev_declaration();

-- -----------------------------------------------------------------------------
-- Administration (discord.manage) — l'URL du webhook n'est jamais renvoyée.
-- -----------------------------------------------------------------------------
create or replace function public.notification_events_list()
returns table (code text, category text, label text, description text, variables text[], default_template text, enabled boolean,
  has_webhook boolean, webhook_hint text, message_template text, mention_mode text, role_id text, updated_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select e.code, e.category, e.label, e.description, e.variables, e.default_template, e.enabled, e.webhook_url is not null,
    case when e.webhook_url is not null then '…' || right(e.webhook_url, 4) end, e.message_template, e.mention_mode, e.role_id, e.updated_at
  from public.notification_events e where private.has_perm('discord.manage') order by e.sort_order
$$;

-- p_webhook : nouvelle URL, '' pour la retirer, null pour la laisser inchangée.
create or replace function public.notification_event_save(p_code text, p_enabled boolean, p_webhook text, p_template text, p_mention text, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare old public.notification_events;
begin
  perform private.require_perm('discord.manage');
  select * into old from public.notification_events where code = p_code for update;
  if old.code is null then raise exception 'Événement inconnu' using errcode = 'P0002'; end if;
  if p_webhook is not null and p_webhook <> '' and p_webhook !~ '^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/[0-9]{5,25}/[A-Za-z0-9_-]{20,200}$' then
    raise exception 'URL de webhook Discord invalide (https://discord.com/api/webhooks/…)' using errcode = '22023';
  end if;
  if p_mention = 'role' and coalesce(p_role, '') !~ '^[0-9]{5,25}$' then raise exception 'Identifiant de rôle Discord numérique requis' using errcode = '22023'; end if;
  if p_template is not null and p_template ~* '@(everyone|here)' then raise exception 'Les mentions @everyone et @here sont interdites' using errcode = '22023'; end if;
  update public.notification_events set enabled = p_enabled,
    webhook_url = case when p_webhook is null then webhook_url when p_webhook = '' then null else p_webhook end,
    message_template = nullif(trim(coalesce(p_template, '')), ''), mention_mode = p_mention, role_id = nullif(p_role, ''),
    updated_by = auth.uid(), updated_at = now()
  where code = p_code;
  perform private.audit('notification_event_save', 'notification_events', p_code,
    jsonb_build_object('enabled', old.enabled, 'webhook', old.webhook_url is not null, 'template', old.message_template, 'mention', old.mention_mode, 'role', old.role_id),
    jsonb_build_object('enabled', p_enabled, 'webhook', case when p_webhook is null then old.webhook_url is not null else p_webhook <> '' end,
      'template', p_template, 'mention', p_mention, 'role', p_role), 'discord');
end $$;

-- Message de test (mentionne l'administrateur s'il a choisi « personne concernée »).
create or replace function public.notification_event_test(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; v_vars jsonb := '{}'::jsonb; v text;
begin
  perform private.require_perm('discord.manage');
  select * into e from public.notification_events where code = p_code;
  if e.code is null then raise exception 'Événement inconnu' using errcode = 'P0002'; end if;
  foreach v in array e.variables loop v_vars := v_vars || jsonb_build_object(v, '[' || v || ']'); end loop;
  insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload, mention_discord_id)
  values (p_code, 'test-' || p_code || '-' || extract(epoch from clock_timestamp())::text, 'person', 'Test : ' || e.label, '/',
    v_vars || jsonb_build_object('test', true), (select discord_id from public.profiles where id = auth.uid()));
end $$;

create or replace function public.notification_site_url_save(p_url text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('discord.manage');
  if p_url !~ '^https://[a-z0-9.-]+(/.*)?$' then raise exception 'Adresse https:// attendue' using errcode = '22023'; end if;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'notifications', coalesce(max(version), 0) + 1, jsonb_build_object('site_url', rtrim(p_url, '/')), 'Adresse du site', auth.uid()
  from public.settings_versions where key = 'notifications';
end $$;

-- Configuration pour l'Edge Function : bot (facultatif) + adresse du site.
create or replace function public.discord_config()
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(private.setting('discord'), '{}'::jsonb) || coalesce(private.setting('notifications'), '{}'::jsonb)
$$;

-- Réservation : la configuration de l'événement est jointe (rendu à l'envoi).
drop function public.discord_outbox_claim(int);
create or replace function public.discord_outbox_claim(p_limit int default 20)
returns table (id uuid, event_type text, company_id uuid, message text, link text, attempts int, recipient_discord_id text, company_name text,
  payload jsonb, template text, webhook_url text, mention_mode text, role_id text)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select o.id from public.discord_outbox o
    where (o.status in ('pending', 'failed') and o.next_attempt_at <= now()) or (o.status = 'sending' and o.locked_at < now() - interval '5 minutes')
    order by o.created_at limit p_limit for update skip locked
  ), upd as (
    update public.discord_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1,
      recipient_discord_id = coalesce(o.mention_discord_id,
        (select l.discord_id from public.company_leaders l where l.company_id = o.company_id and l.ended_at is null))
    from due where o.id = due.id returning o.*
  )
  select u.id, u.event_type, u.company_id, u.message, u.link, u.attempts, u.recipient_discord_id, c.name, u.payload,
    coalesce(e.message_template, e.default_template, '{mention} {message}\n{lien}'), e.webhook_url, coalesce(e.mention_mode, 'destinataire'), e.role_id
  from upd u left join public.companies c on c.id = u.company_id left join public.notification_events e on e.code = u.event_type;
end $$;
revoke all on function public.discord_outbox_claim(int) from public, anon, authenticated;
grant execute on function public.discord_outbox_claim(int) to service_role;

alter table public.notification_events enable row level security;
revoke all on public.notification_events from anon, authenticated;
grant execute on function public.notification_events_list(), public.notification_event_save(text, boolean, text, text, text, text),
  public.notification_event_test(text), public.notification_site_url_save(text) to authenticated;

create or replace function public.notification_site_url()
returns text language sql stable security definer set search_path = '' as $$
  select private.setting('notifications') ->> 'site_url' where private.has_perm('discord.manage')
$$;
grant execute on function public.notification_site_url() to authenticated;
