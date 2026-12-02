-- Permissions par grade / service, demandes d'accès
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Nouveau', '400000000000000011') as newbie,
  tests.create_user('Patron', '500000000000000011') as boss, tests.create_user('Gestion', '400000000000000012') as manager;
grant select on u to authenticated;
select tests.approve((select admin from u), array['admin.users', 'admin.permissions', 'admin.settings']);
select tests.approve((select manager from u), array['companies.manage']);
create temp table k(g uuid, s uuid, a uuid); grant all on k to authenticated;

-- Demande d'accès Préfecture
select tests.login((select newbie from u));
select tests.throws($$select public.request_access('', 'Kader', 'prefecture')$$, 'nom et prénom obligatoires', '22023');
select tests.throws($$select public.request_access('Amine', 'Kader', 'entreprise')$$, 'entreprise : nom de l''entreprise obligatoire', '22023');
select public.request_access('amine', 'Kader', 'prefecture', null, 'Recrutement SDLP');
select tests.ok((select rp_name = 'Amine KADER' and access_kind = 'prefecture' and requested_at is not null from public.profiles where id = auth.uid()),
  'la demande renseigne le profil (nom RP « Prénom NOM »)');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select admin from u) and title like 'Demande d''accès Préfecture%') = 1,
  'les administrateurs des comptes sont notifiés');

select tests.login((select admin from u));
insert into k(g, s) select public.admin_upsert_grade(null, 'Brigadier', null, 10, true), public.admin_upsert_service(null, 'sdlp2', 'SDLP 2', null, true, 5);
select public.admin_set_account_status((select newbie from u), 'approved', null);
select tests.ok((select count(*) from public.my_permissions()) >= 3, 'administrateur : permissions effectives');
-- Permissions par grade et service
select public.admin_set_role_permission('grade', (select g from k), 'rh.read', true);
select public.admin_set_role_permission('service', (select s from k), 'calendar.read', true);
select tests.throws($$select public.admin_set_role_permission('poste', (select g from k), 'rh.read', true)$$, 'type inconnu refusé', '22023');
select public.admin_set_assignment((select newbie from u), 'Amine KADER', (select g from k), (select s from k), 'Affectation');
select tests.logout();
select tests.ok((select count(*) from public.agents where discord_id = '400000000000000011' and first_name = 'Amine' and last_name = 'KADER') = 1,
  'approbation : la fiche RH est créée automatiquement');
select tests.ok((select grade_id = (select g from k) and service_id = (select s from k) from public.agents where discord_id = '400000000000000011'),
  'grade et service reportés sur la fiche RH');

select tests.login((select newbie from u));
select tests.ok((select array_agg(x order by x) from public.my_permissions() x) = array['calendar.read', 'rh.read'], 'permissions héritées du grade et du service');
select tests.ok((select count(*) from public.agents) >= 1, 'la permission du grade ouvre réellement l''accès (RLS)');
select tests.logout();

select tests.login((select admin from u));
select public.admin_set_role_permission('grade', (select g from k), 'rh.read', false);
select tests.logout();
select tests.login((select newbie from u));
select tests.ok(not exists (select 1 from public.my_permissions() x where x = 'rh.read'), 'retrait au niveau du grade effectif immédiatement');
select tests.throws($$select public.admin_set_role_permission('grade', (select g from k), 'rh.read', true)$$, 'attribution réservée à admin.permissions', '42501');
select tests.logout();

-- Garde-fou du dernier administrateur des permissions
select tests.login((select admin from u));
select public.admin_set_role_permission('service', (select s from k), 'admin.permissions', true);
select public.admin_set_assignment((select admin from u), 'Admin', null, (select s from k), 'Direction');
select public.admin_set_permission((select admin from u), 'admin.permissions', false);
select tests.ok(exists (select 1 from public.my_permissions() x where x = 'admin.permissions'), 'admin.permissions conservée via le service');
select tests.throws($$select public.admin_set_role_permission('service', (select s from k), 'admin.permissions', false)$$, 'le dernier détenteur ne peut pas être retiré', '42501');
select tests.logout();

-- Demande d'accès dirigeant
select tests.login((select boss from u));
select public.request_access('Jean', 'Morel', 'entreprise', 'Garage Morel');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select manager from u) and title like 'Demande d''accès dirigeant : Garage Morel%') = 1,
  'les gestionnaires des entreprises sont notifiés');
select tests.login((select manager from u));
select tests.ok((select count(*) from public.company_access_requests() where company_name = 'Garage Morel') = 1, 'demande visible par la gestion des entreprises');
select public.company_create('Garage Morel', 'Garage', '500000000000000011', 'Jean MOREL', 'aucune', null, 'Demande d''accès');
select tests.ok((select (companies->0->>'name') = 'Garage Morel' and (companies->0->>'leader')::boolean from public.company_access_requests()), 'la demande indique l''entreprise dont la personne est déjà dirigeante');
select tests.logout();
select tests.login((select boss from u));
select tests.ok((select count(*) from public.my_companies()) = 1, 'le dirigeant accède à son entreprise');
select tests.logout();
select tests.login((select newbie from u));
select tests.throws($$select public.request_access('Autre', 'Nom', 'prefecture')$$, 'une demande déjà traitée ne peut plus être modifiée', '22023');
select tests.logout();
