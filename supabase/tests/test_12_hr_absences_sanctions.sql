-- §8 Absences et sanctions RH
create temp table u as select tests.create_user('RH', '100000000000000002') as rh, tests.create_user('Agent', '400000000000000005') as agent,
  tests.create_user('Autre', '400000000000000006') as other;
grant select on u to authenticated;
select tests.approve((select rh from u), array['rh.read', 'rh.write', 'rh.absences', 'rh.sanctions']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array[]::text[]);
create temp table k(a uuid, abs uuid, s uuid); grant all on k to authenticated;
select tests.login((select rh from u));
insert into k(a) select public.rh_agent_save(null, '{"last_name":"Adams","first_name":"Kevin","discord_id":"400000000000000005"}', false, null);
select tests.logout();

select tests.login((select agent from u));
update k set abs = public.hr_absence_declare((select a from k), current_date + 1, current_date + 3, 'Congé personnel', null);
select tests.ok((select status = 'declaree' and origin = 'agent' from public.hr_absences where id = (select abs from k)), 'l''agent demande une absence (à valider)');
select tests.throws($$select public.hr_absence_decide((select abs from k), 'validee')$$, 'l''agent ne valide pas sa propre absence', '42501');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select rh from u) and category = 'rh') = 1, 'les RH sont notifiées');
select tests.login((select rh from u));
select public.hr_absence_decide((select abs from k), 'validee');
update k set s = public.hr_sanction_create((select a from k), 'exclusion', 'Exclusion conservatoire dans l''attente d''un entretien', current_date - 2, current_date, current_date + 30, null);
select tests.logout();
select tests.ok((select count(*) from public.hr_absences where agent_id = (select a from k) and origin = 'sanction' and status = 'validee') = 1, 'exclusion : absence créée automatiquement');
select tests.login((select agent from u));
select tests.ok((select count(*) from public.hr_sanctions) = 1, 'l''agent consulte la décision le concernant');
select public.hr_sanction_observe((select s from k), 'Je conteste les faits.');
select tests.throws($$select public.hr_sanction_observe((select s from k), 'encore')$$, 'observations présentées une seule fois', '22023');
select tests.logout();
select tests.login((select rh from u));
select public.hr_sanction_transition((select s from k), 'annulee', 'Entretien favorable');
select tests.logout();
select tests.ok((select status from public.hr_absences where origin = 'sanction' and agent_id = (select a from k)) = 'annulee', 'annulation de la sanction : absence liée annulée');
select tests.ok((select count(*) from public.hr_sanction_events where sanction_id = (select s from k)) = 3, 'historique : notification, observations, décision');
select tests.login((select other from u));
select tests.ok((select count(*) from public.hr_sanctions) + (select count(*) from public.hr_absences) = 0, 'un autre agent ne voit ni sanctions ni absences d''autrui');
select tests.logout();
select tests.throws($$delete from public.hr_sanctions$$, 'une sanction ne peut pas être supprimée', '42501');
