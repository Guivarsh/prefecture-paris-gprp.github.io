-- Demandes d'accès service public : pas de refus ni de remise à zéro par erreur.
create temp table u as select
  tests.create_user('Admin comptes', '100000000000000591') as adm,
  tests.create_user('Membre service', '600000000000000591') as mbr,
  tests.create_user('Demande seule', '600000000000000592') as seul;
grant select on u to authenticated;
select tests.approve((select adm from u), array['admin.users', 'admin.permissions', 'budget.manage', 'budget.read']);
update public.profiles set access_kind = 'service', company_name = 'Tribunal', first_name = 'Membre', last_name = 'SERVICE',
  rp_name = 'Membre SERVICE', requested_at = now() where id in ((select mbr from u), (select seul from u));
create temp table k(acc uuid); grant all on k to authenticated;

select tests.login((select adm from u));
insert into k select public.budget_account_save(null, 'Tribunal test', null, true, 9);
select public.budget_member_add((select acc from k), '600000000000000591', 'Membre SERVICE', 'responsable');
select tests.throws($$select public.admin_set_account_status((select mbr from u), 'refused', 'Mauvais service')$$,
  'refus bloqué pour un membre de service', '22023');
select public.admin_set_account_status((select seul from u), 'refused', 'Demande non fondée');
select tests.ok((select status = 'refused' from public.profiles where id = (select seul from u)), 'refus possible sans rattachement');
select public.admin_reset_access((select mbr from u), 'Ancien agent');
select tests.ok((select status = 'pending' and access_kind = 'service' and company_name = 'Tribunal' and rp_name = 'Membre SERVICE'
  from public.profiles where id = (select mbr from u)), 'retrait des effectifs : demande service conservée');
select tests.logout();

select tests.login((select mbr from u));
select tests.ok(exists (select 1 from public.my_budget_accounts() where name = 'Tribunal test'), 'le membre garde l''accès à son service');
select tests.logout();
