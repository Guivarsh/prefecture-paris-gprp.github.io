-- Notifications Discord configurables
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Agent', '400000000000000005') as agent,
  tests.create_user('Autre', '400000000000000006') as other;
grant select on u to authenticated;
select tests.approve((select admin from u), array['discord.manage', 'rh.write', 'rh.contracts', 'calendar.write', 'calendar.override']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array['rh.read']);
create temp table k(a uuid, c uuid); grant all on k to authenticated;

select tests.login((select admin from u));
select tests.ok((select count(*) from public.notification_events_list()) >= 20, 'catalogue des événements configurables');
select tests.throws($$select public.notification_event_save('contrat_a_signer', true, 'https://exemple.com/hook', null, 'destinataire', null)$$, 'URL de webhook non Discord refusée', '22023');
select tests.throws($$select public.notification_event_save('contrat_a_signer', true, null, 'Coucou @everyone', 'destinataire', null)$$, '@everyone interdit', '22023');
select tests.throws($$select public.notification_event_save('alerte_securite', true, null, null, 'role', 'pas-un-id')$$, 'rôle Discord numérique requis', '22023');
select public.notification_event_save('contrat_a_signer', true, 'https://discord.com/api/webhooks/123456789012345678/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789', 'Bonjour {mention}, le contrat {ref} vous attend : {lien}', 'destinataire', null);
select tests.ok((select has_webhook and webhook_hint = '…6789' and message_template like 'Bonjour%' from public.notification_events_list() where code = 'contrat_a_signer'),
  'webhook enregistré mais renvoyé masqué');
select tests.throws($$select webhook_url from public.notification_events$$, 'la table des webhooks n''est pas lisible directement', '42501');
-- Événement désactivé : rien n'est émis
insert into k(a) select public.rh_agent_save(null, '{"last_name":"Kader","first_name":"Amine","discord_id":"400000000000000005"}', false, null);
update k set c = public.contract_create((select a from k), '{"nom":"Amine KADER","type":"CDI","poste":"Agent"}');
select public.contract_send((select c from k));
select public.appointment_save(null, jsonb_build_object('visitor_last_name', 'X', 'reason', 'Y', 'starts_at', now() + interval '2 hours', 'duration_minutes', 30,
  'host_agent_id', (select a from k)), 'test');
select tests.logout();
select tests.ok((select count(*) from public.discord_outbox where event_type = 'contrat_a_signer' and mention_discord_id = '400000000000000005') = 1,
  'événement activé : contrat à signer en file, avec la mention de l''agent');
select tests.ok((select count(*) from public.discord_outbox where event_type = 'rdv_cree') = 0, 'événement désactivé : aucun envoi');

set role service_role;
create temp table cl as select * from public.discord_outbox_claim(10);
reset role;
select tests.ok((select template like 'Bonjour%' and webhook_url like 'https://discord.com/api/webhooks/%' and recipient_discord_id = '400000000000000005'
  from cl where event_type = 'contrat_a_signer'), 'l''envoi utilise le modèle, le webhook et la mention configurés');

select tests.login((select other from u));
select tests.ok((select count(*) from public.notification_events_list()) = 0, 'configuration invisible sans discord.manage');
select tests.throws($$select public.notification_event_save('contrat_a_signer', false, null, null, 'aucune', null)$$, 'modification refusée sans discord.manage', '42501');
select tests.logout();
select tests.login((select admin from u));
select public.notification_event_test('contrat_a_signer');
select public.notification_site_url_save('https://prefecture-paris-gprp.github.io/');
select tests.logout();
select tests.ok((select count(*) from public.discord_outbox where idempotency_key like 'test-%') = 1, 'message de test mis en file');
set role service_role;
select tests.ok((public.discord_config() ->> 'site_url') = 'https://prefecture-paris-gprp.github.io', 'adresse du site disponible pour les liens');
reset role;
select tests.login((select admin from u));
select tests.ok(public.notification_site_url() = 'https://prefecture-paris-gprp.github.io', 'adresse du site lisible par l''administrateur Discord');
select tests.logout();
-- Test avec image d'exemple (avis, rappel, retard)
select tests.login((select admin from u));
select tests.ok(public.notification_test_image_kind('bulletin_emis') = 'avis' and public.notification_test_image_kind('declaration_manquante') = 'retard'
  and public.notification_test_image_kind('contrat_a_signer') is null, 'image d''exemple associée aux bons événements');
select public.notification_event_test('rappel_echeance', 'tests/notifications/rappel_echeance-1764800000000.png');
select tests.throws($$select public.notification_event_test('rappel_echeance', 'entreprise-x/avis/BI-1.png')$$, 'seule une image de test peut être jointe', '22023');
select tests.logout();
select tests.ok((select payload -> 'attachment' ->> 'path' = 'tests/notifications/rappel_echeance-1764800000000.png' and payload -> 'attachment' ->> 'bucket' = 'company-files'
  from public.discord_outbox where event_type = 'rappel_echeance' and idempotency_key like 'test-%'), 'le test joint l''image d''exemple');
select tests.login((select other from u));
select tests.throws($$select public.notification_test_image_kind('bulletin_emis')$$, 'image de test refusée sans discord.manage', '42501');
select tests.logout();
