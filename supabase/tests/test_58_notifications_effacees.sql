-- Une notification effacée ne réapparaît pas au passage suivant des tâches périodiques.
create temp table u as select tests.create_user('Agent notif', '100000000000000581') as a;
grant select on u to authenticated;
select tests.approve((select a from u), array[]::text[]);

select private.notify((select a from u), 'fiscalite', 'Déclaration manquante', null, null, 'normal', null, null, 'test-cle-58');
select private.notify((select a from u), 'fiscalite', 'Sans clé', null, null, 'normal', null, null, null);
select tests.ok((select count(*) from public.notifications where user_id = (select a from u)) = 2, 'notifications créées');

select tests.login((select a from u));
select tests.ok(public.notifications_clear(false) = 2, 'tout effacer');
select tests.logout();

select private.notify((select a from u), 'fiscalite', 'Déclaration manquante', null, null, 'normal', null, null, 'test-cle-58');
select tests.ok(not exists (select 1 from public.notifications where user_id = (select a from u) and dedupe_key = 'test-cle-58'), 'la notification effacée ne revient pas');
select private.notify((select a from u), 'fiscalite', 'Autre', null, null, 'normal', null, null, 'test-cle-58-b');
select tests.ok(exists (select 1 from public.notifications where user_id = (select a from u) and dedupe_key = 'test-cle-58-b'), 'une nouvelle notification arrive normalement');
select private.notify((select a from u), 'fiscalite', 'Sans clé 2', null, null, 'normal', null, null, null);
select tests.ok(exists (select 1 from public.notifications where user_id = (select a from u) and title = 'Sans clé 2'), 'les notifications sans clé ne sont pas bloquées');
delete from public.profiles where id = (select a from u);
select tests.ok(true, 'suppression d''un compte possible');
