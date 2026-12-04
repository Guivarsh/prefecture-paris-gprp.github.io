-- Informations destinées aux services publics (fenêtre à la connexion, une seule fois).
create temp table u as select tests.create_user('Finances', '100000000000000501') as fin, tests.create_user('Policier', '600000000000000501') as cop,
  tests.create_user('Agent', '100000000000000502') as agent, tests.create_user('Patron', '900000000000000501') as boss;
grant select on u to authenticated;
select tests.approve((select fin from u), array['budget.manage']);
select tests.approve((select agent from u), array[]::text[]);
create temp table k(acc uuid, ann uuid); grant all on k to authenticated;
select tests.login((select fin from u));
insert into k(acc) select public.budget_account_save(null, 'Police nationale', null, true, 1);
select public.budget_member_add((select acc from k), '600000000000000501', 'Policier', 'membre');
select tests.throws($$select public.announcement_save(null, 'information', 'X', 'Y', 'prefecture', true, false, null, '[]')$$, 'budget.manage ne publie pas pour la Préfecture', '42501');
update k set ann = public.announcement_save(null, 'information', 'Nouveau : ORSEC / NOVI', 'Explications', 'services', true, true, null, '[]');
select tests.logout();
select tests.login((select cop from u));
select tests.ok((select count(*) from public.announcements_popup()) = 1, 'la fenêtre s''ouvre pour un membre de service (compte en attente)');
select public.announcement_mark_read((select ann from k));
select tests.ok((select count(*) from public.announcements_popup()) = 0, 'plus affichée après « J''ai lu »');
select tests.ok(tests.count('select 1 from public.announcements') = 1, 'toujours consultable dans Informations');
select tests.logout();
select tests.login((select agent from u));
select tests.ok(tests.count('select 1 from public.announcements') = 0 and (select count(*) from public.announcements_popup()) = 0, 'invisible pour un agent hors service public');
select tests.logout();
select tests.login((select boss from u));
select tests.ok(tests.count('select 1 from public.announcements') = 0, 'invisible pour un compte sans service');
select tests.logout();
