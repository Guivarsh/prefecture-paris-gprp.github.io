-- Événements d'entreprise : mention d'un rôle = un seul message groupé
create temp table k(a uuid, b uuid, c uuid); grant all on k to authenticated;
insert into public.companies(code, name, activity) values ('ENT-T1', 'Garage Alpha', 'Garage'), ('ENT-T2', 'Bar Beta', 'Bar'), ('ENT-T3', 'Taxi Gamma', 'Taxi');
insert into k select (select id from public.companies where code = 'ENT-T1'), (select id from public.companies where code = 'ENT-T2'), (select id from public.companies where code = 'ENT-T3');
update public.notification_events set enabled = true, mention_mode = 'destinataire', role_id = null where code = 'periode_ouverte';
select private.enqueue_discord('periode_ouverte', 'open-a', (select a from k), 'Période ouverte.', '/entreprise/a');
select private.enqueue_discord('periode_ouverte', 'open-b', (select b from k), 'Période ouverte.', '/entreprise/b');
select tests.ok((select count(*) from public.discord_outbox where event_type = 'periode_ouverte') = 2, 'personne concernée : un message par entreprise');
delete from public.discord_outbox;
update public.notification_events set mention_mode = 'role', role_id = '1205629589515276359' where code = 'periode_ouverte';
select private.enqueue_discord('periode_ouverte', 'open-a', (select a from k), 'Période ouverte.', '/entreprise/a');
select private.enqueue_discord('periode_ouverte', 'open-b', (select b from k), 'Période ouverte.', '/entreprise/b');
select private.enqueue_discord('periode_ouverte', 'open-c', (select c from k), 'Période ouverte.', '/entreprise/c');
select private.enqueue_discord('periode_ouverte', 'open-b', (select b from k), 'Période ouverte.', '/entreprise/b');
select tests.ok((select count(*) from public.discord_outbox where event_type = 'periode_ouverte') = 1, 'rôle : un seul message groupé');
select tests.ok((select payload ->> 'entreprise' = 'Garage Alpha, Bar Beta, Taxi Gamma' and (payload ->> 'nombre')::int = 3 and link is null and company_id is null
  from public.discord_outbox where event_type = 'periode_ouverte'), 'liste des entreprises, sans doublon ni lien individuel');
set role service_role;
select tests.ok((select mention_mode = 'role' and role_id = '1205629589515276359' and recipient_discord_id is null from public.discord_outbox_claim(10)), 'envoi : mention du rôle seulement');
reset role;
select private.enqueue_discord('periode_ouverte', 'open-a', (select a from k), 'Période ouverte.', '/entreprise/a');
select tests.ok((select count(*) from public.discord_outbox) = 1, 'déjà annoncée : pas de nouveau message');
-- Réglage global
select tests.approve(tests.create_user('Admin', '100000000000000001'), array['discord.manage']);
create temp table n(v int); grant all on n to authenticated;
select tests.login((select id from public.profiles where discord_id = '100000000000000001'));
select tests.throws($$select public.notification_company_mention_set('role', 'abc')$$, 'rôle numérique requis', '22023');
insert into n select public.notification_company_mention_set('role', '1205629589515276359');
select tests.logout();
select tests.ok((select v from n) = (select count(*) from public.notification_events where category = 'Entreprises'), 'tous les événements d''entreprise passent au rôle');
select tests.ok((select bool_and(mention_mode = 'role' and role_id = '1205629589515276359') from public.notification_events where category = 'Entreprises'), 'rôle enregistré partout');
select tests.login((select id from public.profiles where discord_id = '100000000000000001'));
select public.notification_company_mention_set('destinataire');
select tests.logout();
select tests.ok((select bool_and(mention_mode = 'destinataire' and role_id is null) from public.notification_events where category = 'Entreprises'), 'retour aux dirigeants un par un');
