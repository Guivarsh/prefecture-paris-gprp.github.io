-- §41 Authentification et permissions
insert into private.bootstrap_admins(discord_id) values ('100000000000000001');
create temp table ids as select
  tests.create_user('Admin', '100000000000000001') as admin,
  tests.create_user('Nouveau', '200000000000000002') as newbie,
  tests.create_user('Agent', '300000000000000003') as agent,
  tests.create_user('Gradé', '400000000000000004') as boss;
grant select on ids to authenticated;

-- Amorçage
select tests.ok((select status from public.profiles where id = (select admin from ids)) = 'approved',
  'le compte Discord d''amorçage est approuvé');
select tests.ok((select discord_id from public.profiles where id = (select newbie from ids)) = '200000000000000002',
  'l''identifiant Discord stable est enregistré');

-- Nouveau compte en attente
select tests.ok((select status from public.profiles where id = (select newbie from ids)) = 'pending',
  'un nouveau compte est créé « en attente »');
select tests.login((select newbie from ids));
select tests.ok((select count(*) from public.profiles) = 1, 'un compte en attente ne voit que son propre profil');
select tests.ok((select count(*) from public.services) = 0, 'un compte en attente ne lit pas les référentiels');
select tests.ok((select count(*) from public.my_permissions()) = 0, 'un compte en attente n''a aucune permission');
select tests.throws($$select public.admin_set_account_status((select newbie from ids), 'approved')$$,
  'un compte en attente ne peut pas s''auto-approuver', '42501');
select tests.throws($$update public.profiles set status = 'approved' where id = auth.uid()$$,
  'mise à jour directe du statut refusée', '42501');
select tests.throws($$insert into public.user_permissions values (auth.uid(), 'admin.users', null, now())$$,
  'auto-attribution directe de permission refusée', '42501');
select tests.logout();

-- Approbation par l'administrateur
select tests.login((select admin from ids));
select tests.ok((select count(*) from public.profiles) = 4, 'l''administrateur voit tous les comptes, y compris en attente');
select public.admin_set_account_status((select newbie from ids), 'approved', null);
select public.admin_set_account_status((select agent from ids), 'approved', null);
select public.admin_set_account_status((select boss from ids), 'approved', null);
select tests.throws($$select public.admin_set_account_status((select admin from ids), 'suspended', 'x')$$,
  'impossible de modifier son propre statut', '42501');
select tests.throws($$select public.admin_set_account_status((select agent from ids), 'suspended', '')$$,
  'la suspension exige un motif', '22023');
-- Un grade élevé ne donne aucun droit
select tests.logout();
insert into public.grades(name, rank) values ('Préfet', 100) on conflict (name) do nothing;
select tests.login((select admin from ids));
select public.admin_set_assignment((select boss from ids), 'Préfet Test',
  (select id from public.grades where name = 'Préfet'), null, 'nomination');
select public.admin_set_permission((select agent from ids), 'rh.read', true, 'affectation RH');
select tests.logout();

select tests.ok((select status from public.profiles where id = (select newbie from ids)) = 'approved', 'approbation effective');
select tests.ok((select count(*) from public.access_events where user_id = (select newbie from ids) and action = 'status_changed') = 1,
  'l''historique d''accès est conservé');
select tests.ok((select count(*) from public.audit_log where action = 'account_status') = 3, 'approbations auditées');

select tests.login((select boss from ids));
select tests.ok(not private.has_perm('rh.read'), 'le grade « Préfet » ne donne pas automatiquement de permission');
select tests.ok((select count(*) from public.audit_log) = 0, 'sans audit.read, le journal est invisible');
select tests.logout();

select tests.login((select agent from ids));
select tests.ok(private.has_perm('rh.read'), 'permission granulaire accordée indépendamment du grade');
select tests.throws($$select public.admin_set_permission(auth.uid(), 'admin.users', true)$$,
  'un agent ne peut pas s''attribuer de permission', '42501');
select tests.throws($$delete from public.audit_log$$, 'le journal d''audit ne peut pas être supprimé', '42501');
select tests.throws($$update public.audit_log set action = 'x'$$, 'le journal d''audit ne peut pas être modifié', '42501');
select tests.throws($$insert into public.audit_log(action, entity) values ('faux', 'x')$$,
  'aucune écriture directe dans le journal', '42501');
select tests.logout();

-- Suspension : perte immédiate des droits sans perte des permissions enregistrées
select tests.login((select admin from ids));
select public.admin_set_account_status((select agent from ids), 'suspended', 'Enquête interne');
select tests.logout();
select tests.login((select agent from ids));
select tests.ok(not private.has_perm('rh.read'), 'un compte suspendu perd ses droits effectifs');
select tests.ok((select status from public.profiles where id = auth.uid()) = 'suspended', 'il voit son statut « suspendu »');
select tests.ok((select count(*) from public.profiles) = 1, 'un compte suspendu ne voit plus l''annuaire');
select tests.logout();
select tests.ok((select count(*) from public.user_permissions where user_id = (select agent from ids)) = 1,
  'les permissions sont conservées pour une éventuelle réactivation');

-- Garde-fou du dernier administrateur
select tests.login((select admin from ids));
select tests.throws($$select public.admin_set_permission((select admin from ids), 'admin.permissions', false, 'test')$$,
  'impossible de retirer le dernier administrateur des permissions', '42501');
select tests.throws($$select public.admin_set_permission((select agent from ids), 'finance.read', true)$$,
  'aucune permission sur un compte non approuvé', '22023');
-- Notifications : isolation
select tests.logout();
select tests.login((select newbie from ids));
select tests.ok((select count(*) from public.notifications) = 1, 'le compte approuvé voit sa notification d''approbation');
select tests.ok((select count(*) from public.notifications where user_id <> auth.uid()) = 0, 'aucune notification d''autrui');
select tests.ok(public.mark_notifications(null, true) = 1, 'marquage lu de ses propres notifications');
select tests.logout();

-- Anonyme : aucun accès
set role anon;
select tests.throws($$select * from public.profiles$$, 'anon ne lit pas les profils', '42501');
select tests.throws($$select public.my_permissions()$$, 'anon ne peut pas appeler les RPC', '42501');
reset role;
