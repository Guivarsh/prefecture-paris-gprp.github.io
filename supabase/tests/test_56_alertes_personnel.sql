-- Alertes « toute la Préfecture » : personnel uniquement (ni entreprises ni services publics).
create temp table u as select
  tests.create_user('Garde alertes perso', '100000000000000561') as garde,
  tests.create_user('Agent gradé', '100000000000000562') as agent,
  tests.create_user('Patron entreprise', '650000000000000561') as patron,
  tests.create_user('Membre service public', '660000000000000561') as membre;
grant select on u to authenticated;
select tests.approve((select garde from u), array['security.visitors']);
select tests.approve((select agent from u));
select tests.approve((select patron from u));
select tests.approve((select membre from u));
insert into public.grades(name, rank) values ('Gardien test 56', 10) on conflict (name) do nothing;
update public.profiles set grade_id = (select id from public.grades where name = 'Gardien test 56') where id = (select agent from u);
create temp table k(a uuid); grant all on k to authenticated;

select tests.ok(private.is_prefecture_staff((select agent from u)) and private.is_prefecture_staff((select garde from u)), 'grade ou permission : personnel');
select tests.ok(not private.is_prefecture_staff((select patron from u)) and not private.is_prefecture_staff((select membre from u)), 'entreprise et service public : hors personnel');

select tests.login((select garde from u));
insert into k(a) select public.security_alert_raise('incendie', 'prefecture', 'Fumée au 3e', '3e étage', '[]', array['Évacuer'], array['Évacuez par l''escalier']);
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and entity_id = (select a from k)::text) = 1, 'l''agent est notifié');
select tests.ok((select count(*) from public.notifications where user_id in ((select patron from u), (select membre from u)) and entity_id = (select a from k)::text) = 0,
  'entreprise et service public : aucune notification');
select tests.login((select patron from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 0, 'entreprise : pas de gyrophare');
select tests.ok(tests.count('select 1 from public.security_alerts') = 0, 'entreprise : alerte illisible');
select tests.logout();
select tests.login((select membre from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 0, 'service public : pas de gyrophare');
select tests.logout();
select tests.login((select agent from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 1, 'agent : gyrophare');
select tests.logout();

select tests.login((select garde from u));
select public.security_alert_lift((select a from k), null);
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id in ((select patron from u), (select membre from u)) and title like '%Fin d''alerte%') = 0,
  'fin d''alerte : rien pour les comptes extérieurs');
