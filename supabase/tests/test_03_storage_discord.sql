-- §41 Storage privé, notification Discord, panne et reprise de la file
delete from public.tax_rule_versions; -- règles propres au test
insert into public.tax_rule_versions(version, params, reason, source) values (1,
  '{"baremeIS":[{"taux":0,"jusqua":20000,"libelle":""},{"taux":17,"jusqua":null,"libelle":""}],
    "baremeCot":[{"taux":0,"jusqua":null,"libelle":""}],"baremeCotBase":"individuel","majoration":10,"delaiJours":2,
    "exoActive":false,"exoIS":85,"exoCot":35,"exoPeriodes":3,"exoDegressif":true,"debutSuivi":"2020-S01","delaiPaiementJours":2}', 'test', 'import');
create temp table u as select
  tests.create_user('Admin', '100000000000000001') as admin,
  tests.create_user('Agent', '100000000000000003') as agent,
  tests.create_user('Patron A', '500000000000000001') as pa,
  tests.create_user('Patron B', '500000000000000002') as pb;
grant select on u to authenticated;
select tests.approve((select admin from u), array['companies.manage', 'discord.manage', 'finance.declarations']);
select tests.approve((select agent from u), array['rh.read']);
create temp table c(id uuid, other uuid); grant all on c to authenticated;
select tests.login((select admin from u));
insert into c(id) select public.company_create('Garage', null, '500000000000000001', 'Patron A', 'aucune', null, 't');
update c set other = public.company_create('Autre', null, '500000000000000002', 'Patron B', 'aucune', null, 't');
select tests.logout();

-- Storage : fichiers d'entreprise privés
insert into storage.objects(bucket_id, name) values
  ('company-files', (select id from c)::text || '/bulletins/BI-AAAAAA.pdf'),
  ('company-files', (select other from c)::text || '/bulletins/BI-BBBBBB.pdf'),
  ('company-files', 'pas-un-uuid/x.pdf');
select tests.ok((select not public from storage.buckets where id = 'company-files'), 'le bucket des entreprises est privé');
select tests.login((select pa from u));
select tests.ok((select count(*) from storage.objects) = 1, 'le dirigeant ne voit que les fichiers de son entreprise');
select tests.throws($$insert into storage.objects(bucket_id, name) values ('company-files', (select id from c)::text || '/faux.pdf')$$,
  'un dirigeant ne peut pas déposer de faux bulletin', '42501');
select tests.logout();
select tests.login((select agent from u));
select tests.ok((select count(*) from storage.objects) = 0, 'un agent sans permission financière ne voit aucun fichier d''entreprise');
select tests.logout();

-- File Discord : création, panne, reprise, dirigeant résolu à l'envoi
select private.enqueue_discord('bulletin_emis', 'k1', (select id from c), 'Bulletin disponible.', '/entreprise/x');
select private.enqueue_discord('bulletin_emis', 'k1', (select id from c), 'Doublon', null);
select tests.ok((select count(*) from public.discord_outbox where idempotency_key = 'k1') = 1, 'clé d''idempotence : pas de doublon');

-- Changement de dirigeant APRÈS la création de l'événement
select tests.login((select admin from u));
select public.company_set_leader((select id from c), '500000000000000009', 'Patron C', 'Cession');
select tests.logout();

set role service_role;
create temp table claim1 as select * from public.discord_outbox_claim(10);
select tests.ok((select count(*) from claim1) = 1, 'le message est réservé pour envoi');
select tests.ok((select recipient_discord_id from claim1) = '500000000000000009',
  'le destinataire est le dirigeant ACTUEL au moment de l''envoi');
select tests.ok((select count(*) from public.discord_outbox_claim(10)) = 0, 'un message réservé n''est pas envoyé deux fois');
-- Panne Discord
select public.discord_outbox_fail((select id from claim1), 'HTTP 503 Discord indisponible');
reset role;
select tests.ok((select status = 'failed' and attempts = 1 and next_attempt_at > now() and last_error like 'HTTP 503%'
  from public.discord_outbox where idempotency_key = 'k1'), 'échec enregistré avec erreur et retentative différée');
update public.discord_outbox set next_attempt_at = now() - interval '1 second' where idempotency_key = 'k1';
set role service_role;
create temp table claim2 as select * from public.discord_outbox_claim(10);
select public.discord_outbox_complete((select id from claim2), '1234567890');
reset role;
select tests.ok((select status = 'sent' and attempts = 2 and discord_message_id = '1234567890'
  from public.discord_outbox where idempotency_key = 'k1'), 'reprise de la file : message envoyé à la 2e tentative');

-- Abandon après max_attempts puis relance manuelle
select private.enqueue_discord('rappel', 'k2', (select id from c), 'Rappel.', null);
update public.discord_outbox set max_attempts = 1 where idempotency_key = 'k2';
set role service_role;
select public.discord_outbox_fail(id, 'timeout') from public.discord_outbox_claim(10);
reset role;
select tests.ok((select status from public.discord_outbox where idempotency_key = 'k2') = 'dead', 'abandon après le nombre maximal de tentatives');
select tests.login((select agent from u));
select tests.throws($$select public.discord_outbox_retry((select id from public.discord_outbox limit 1))$$, 'relance refusée sans discord.manage', '42501');
select tests.logout();
select tests.login((select admin from u));
select public.discord_outbox_retry((select id from public.discord_outbox where idempotency_key = 'k2'));
select tests.ok((select status from public.discord_outbox where idempotency_key = 'k2') = 'pending', 'relance manuelle des échecs');
select tests.logout();

-- Fonctions serveur inaccessibles au client
select tests.login((select admin from u));
select tests.throws($$select * from public.discord_outbox_claim(1)$$, 'le client ne peut pas réserver la file', '42501');
select tests.throws($$select public.assessment_pdf_result(gen_random_uuid(), 'x', null)$$, 'le client ne peut pas marquer un PDF comme généré', '42501');
select tests.throws($$select public.admin_set_setting('discord', '{"guild_id":"123456","channel_id":"123456","token":"abc"}', 'test')$$,
  'aucun secret ne peut être stocké dans les paramètres', '42501');
select tests.logout();
insert into public.user_permissions(user_id, permission_code) values ((select admin from u), 'admin.settings');
select tests.login((select admin from u));
select tests.throws($$select public.admin_set_setting('discord', '{"guild_id":"123456","channel_id":"123456","token":"abc"}', 'test')$$,
  'un paramètre Discord contenant un token est refusé', '22023');
select public.admin_set_setting('discord', '{"guild_id":"123456789","channel_id":"987654321","enabled":true}', 'Configuration');
select tests.logout();
set role service_role;
select tests.ok((public.discord_config() ->> 'channel_id') = '987654321', 'l''Edge Function lit la configuration du salon');
reset role;
