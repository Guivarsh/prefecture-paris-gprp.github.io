-- Absences dans le calendrier et suppression
create temp table u as select tests.create_user('RH', '100000000000000001') as rh, tests.create_user('Agent', '400000000000000041') as agent,
  tests.create_user('Accueil', '400000000000000042') as cal, tests.create_user('Autre', '400000000000000043') as other;
grant select on u to authenticated;
select tests.approve((select rh from u), array['rh.write', 'rh.read', 'rh.absences', 'rh.sanctions']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select cal from u), array['calendar.read']);
select tests.approve((select other from u), array[]::text[]);
create temp table k(a uuid, o uuid, abs1 uuid, abs2 uuid, abs3 uuid); grant all on k to authenticated;

select tests.login((select rh from u));
insert into k(a, o) select public.rh_agent_save(null, '{"last_name":"Kader","first_name":"Amine","discord_id":"400000000000000041"}', false, null),
  public.rh_agent_save(null, '{"last_name":"Autre","first_name":"Paul","discord_id":"400000000000000043"}', false, null);
update k set abs1 = public.hr_absence_declare((select a from k), current_date, current_date + 2, 'Raison médicale');
select public.hr_sanction_create((select a from k), 'exclusion', 'Faute', current_date - 1, current_date + 5, current_date + 6, null);
update k set abs3 = (select id from public.hr_absences where origin = 'sanction');
select tests.logout();

select tests.login((select agent from u));
update k set abs2 = public.hr_absence_declare((select a from k), current_date + 10, current_date + 11, 'Congés');
select tests.ok((select count(*) from public.calendar_absences(current_date - 1, current_date + 30)) = 3, 'l''agent voit ses absences dans le calendrier');
select tests.ok((select reason = 'Raison médicale' and details and can_delete from public.calendar_absences(current_date - 1, current_date + 30) where id = (select abs1 from k)),
  'l''agent voit le détail de son absence et peut la supprimer');
select tests.ok((select not can_delete from public.calendar_absences(current_date - 1, current_date + 30) where id = (select abs3 from k)), 'absence liée à une sanction : pas de suppression par l''agent');
select tests.throws($$select public.hr_absence_delete((select abs3 from k))$$, 'suppression refusée pour une absence de sanction', '42501');
select public.hr_absence_delete((select abs2 from k), 'Plus nécessaire');
select tests.ok((select count(*) from public.calendar_absences(current_date - 1, current_date + 30)) = 2, 'absence supprimée : disparaît du calendrier');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select rh from u) and title like '%a supprimé son absence%') = 1, 'la direction est prévenue');

select tests.login((select cal from u));
select tests.ok((select count(*) = 2 and bool_and(reason is null and not details and not can_delete) from public.calendar_absences(current_date - 1, current_date + 30)),
  'l''accueil voit « absent » sans le motif');
select tests.throws($$select public.hr_absence_delete((select abs1 from k))$$, 'l''accueil ne peut pas supprimer', '42501');
select tests.logout();

select tests.login((select other from u));
select tests.ok((select count(*) from public.calendar_absences(current_date - 1, current_date + 30)) = 0, 'un autre agent ne voit pas les absences des collègues');
select tests.throws($$select public.hr_absence_delete((select abs1 from k))$$, 'ni ne peut les supprimer', '42501');
select tests.logout();

select tests.login((select rh from u));
select public.hr_absence_delete((select abs1 from k), 'Erreur de saisie');
select tests.ok((select count(*) from public.calendar_absences(current_date - 1, current_date + 30)) = 1, 'la direction supprime une absence');
select tests.throws($$select public.hr_absence_delete((select abs1 from k))$$, 'pas de double suppression', 'P0002');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and title like '%supprimée par la direction%') = 1, 'l''agent est prévenu');
select tests.ok((select count(*) from public.audit_log where action = 'absence_delete') = 2, 'trace conservée au journal d''audit');
