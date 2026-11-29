-- Notifications push et préférences
create temp table u as select tests.create_user('Agent', '400000000000000021') as agent, tests.create_user('Autre', '400000000000000022') as other,
  tests.create_user('Attente', '400000000000000023') as waiting;
grant select on u to authenticated;
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array[]::text[]);
create temp table k(sub uuid); grant all on k to authenticated, service_role;
update public.profiles set status = 'refused' where id = (select waiting from u);

select tests.login((select agent from u));
select tests.ok(public.push_public_key() is null, 'pas de clé tant que le service n''est pas initialisé');
select tests.throws($$select public.push_test()$$, 'test impossible sans appareil abonné', '22023');
select tests.throws($$select public.push_subscribe('http://insecure', repeat('A', 87), repeat('b', 22))$$, 'adresse non https refusée', '23514');
insert into k select public.push_subscribe('https://fcm.googleapis.com/fcm/send/abc', repeat('A', 87), repeat('b', 22), 'Android – Chrome');
select public.set_notification_preference('securite', true, false);
select public.push_test();
select tests.ok((select count(*) from public.push_subscriptions) = 1, 'l''agent voit son appareil');
select tests.throws($$select p256dh from public.push_subscriptions$$, 'les clés de l''abonnement ne sont pas relisibles', '42501');
select tests.logout();

select tests.ok((select count(*) from public.push_outbox where user_id = (select agent from u)) = 1, 'test mis en file d''envoi');
select private.notify((select agent from u), 'securite', 'Alerte', null, '/', 'urgent');
select private.notify((select agent from u), 'contrats', 'Contrat à signer', null, '/', 'high');
select private.notify((select other from u), 'contrats', 'Contrat', null, '/', 'high');
select tests.ok((select count(*) from public.push_outbox where user_id = (select agent from u)) = 2, 'catégorie coupée : pas d''envoi sur l''appareil');
select tests.ok((select count(*) from public.push_outbox where user_id = (select other from u)) = 0, 'sans appareil : rien en file');
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and category = 'securite') = 1, 'la notification reste visible dans le site');

set role service_role;
select public.push_keys_init('BPub', '{"kty":"EC"}');
create temp table cl as select * from public.push_outbox_claim(10);
select tests.ok((select count(*) from cl) = 2 and (select bool_and(jsonb_array_length(subscriptions) = 1) from cl), 'réservation avec les appareils de la personne');
select public.push_outbox_result((select id from cl where title = 'Contrat à signer'), false, false, 'HTTP 410', array[(select sub from k)], null);
reset role;
select tests.ok((select count(*) from public.push_subscriptions) = 0, 'abonnement expiré supprimé');
select tests.login((select agent from u));
select tests.ok(public.push_public_key() = 'BPub', 'clé publique disponible pour s''abonner');
select tests.throws($$select public.push_keys_get()$$, 'clé privée inaccessible au navigateur', '42501');
select tests.logout();
select tests.login((select waiting from u));
select tests.throws($$select public.push_subscribe('https://x.example/a', repeat('A', 87), repeat('b', 22))$$, 'compte refusé : abonnement impossible', '42501');
select tests.logout();
