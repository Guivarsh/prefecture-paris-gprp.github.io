-- §8 Ressources humaines : fiches agents, enregistrement direct, historique, confidentialité
insert into private.bootstrap_admins(discord_id) values ('100000000000000001');
create temp table u as select
  tests.create_user('Admin', '100000000000000001') as admin,
  tests.create_user('RH', '100000000000000002') as rh,
  tests.create_user('Agent existant', '300000000000000003') as existing,
  tests.create_user('Curieux', '300000000000000004') as other;
grant select on u to authenticated;
-- (appel explicite retiré : le déclencheur de connexion suffit)
select tests.approve((select rh from u), array['rh.read', 'rh.write']);
select tests.approve((select other from u), array['calendar.read']);

select tests.ok((select count(*) from public.grades) >= 16, 'les 16 grades de la sauvegarde sont disponibles');
select tests.ok((select count(*) from public.services where name in ('Direction', 'Ressources humaines', 'Sécurité', 'SDLP')) = 4, 'services du cahier des charges et de la sauvegarde');
select tests.ok(exists (select 1 from public.user_permissions where user_id = (select admin from u) and permission_code = 'rh.write'),
  'l''administrateur initial reçoit les droits RH');

create temp table a(me uuid, newbie uuid, ex uuid); grant all on a to authenticated;
select tests.login((select admin from u));
-- L'administrateur s'enregistre lui-même avec son grade
insert into a(me) select public.rh_agent_save(null, jsonb_build_object('last_name', 'Bergeron', 'first_name', 'Maël',
  'discord_id', '100000000000000001', 'grade_id', (select id from public.grades where name = 'Préfet'),
  'service_id', (select id from public.services where name = 'Direction'), 'email', 'mael@exemple.fr', 'phone', '06 33 34 65 88',
  'birth_date', '1990-05-01', 'address', '1 rue de Lutèce, Paris'), false, null);
select tests.ok((select rp_name = 'Maël BERGERON' and grade_id = (select id from public.grades where name = 'Préfet')
  from public.profiles where id = (select admin from u)), 'l''administrateur apparaît avec son grade (profil lié à sa fiche)');
-- Nouvel employé enregistré avant sa première connexion, accès autorisé directement
update a set newbie = public.rh_agent_save(null, jsonb_build_object('last_name', 'Kader', 'first_name', 'Amine',
  'discord_id', '400000000000000005', 'grade_id', (select id from public.grades where name = 'Agent service de la protection'),
  'birth_date', '1999-12-10', 'phone', '0612345678', 'email', 'amine@exemple.fr', 'address', 'Paris'), true, null);
-- Employé ayant déjà un compte en attente
update a set ex = public.rh_agent_save(null, jsonb_build_object('last_name', 'Durand', 'first_name', 'Léa', 'discord_id', '300000000000000003'), true, null);
select tests.throws($$select public.rh_agent_save(null, '{"last_name":"X","first_name":"Y","discord_id":"300000000000000003"}', false, null)$$,
  'une seule fiche par identifiant Discord', '23505');
select tests.throws($$select public.rh_agent_save(null, '{"last_name":"X","first_name":"Y","discord_id":"pseudo#1234"}', false, null)$$,
  'un pseudonyme est refusé', '22023');
select tests.throws($$select public.rh_agent_save(null, '{"last_name":"X","first_name":"Y","discord_id":"400000000000000099","email":"pas-un-mail"}', false, null)$$,
  'adresse e-mail invalide refusée', '23514');
select tests.logout();

select tests.ok((select status = 'approved' and rp_name = 'Léa DURAND' from public.profiles where id = (select existing from u)),
  'un compte en attente est approuvé dès l''enregistrement RH autorisé');
select tests.ok((select matricule ~ '^AG-[0-9]{6}$' from public.agents where id = (select newbie from a)), 'matricule attribué');

-- Première connexion du nouvel employé : directement enregistré
create temp table n as select tests.create_user('Amine', '400000000000000005') as id;
grant select on n to authenticated;
select tests.ok((select status from public.profiles where id = (select id from n)) = 'approved',
  'à sa première connexion, l''employé enregistré accède directement à l''application');
select tests.ok((select profile_id from public.agents where id = (select newbie from a)) = (select id from n), 'fiche liée au compte Discord');
select tests.ok((select count(*) from public.user_permissions where user_id = (select id from n)) = 0, '… sans aucune permission par défaut (moindre privilège)');

-- Sans autorisation d'accès : le compte reste en attente
select tests.login((select rh from u));
select tests.throws($$select public.rh_agent_save(null, '{"last_name":"Z","first_name":"Z","discord_id":"400000000000000077"}', true, null)$$,
  'autoriser l''accès exige admin.users', '42501');
select public.rh_agent_save(null, '{"last_name":"Petit","first_name":"Jean","discord_id":"400000000000000077"}', false, null);
select tests.throws($$select public.rh_agent_save((select newbie from a), jsonb_build_object('last_name','Kader','first_name','Amine','discord_id','400000000000000005'), false, '')$$,
  'modifier une fiche exige un motif', '22023');
select public.rh_agent_save((select newbie from a), jsonb_build_object('last_name', 'Kader', 'first_name', 'Amine', 'discord_id', '400000000000000005',
  'grade_id', (select id from public.grades where name = 'Responsable service de la protection'), 'phone', '0699999999'), false, 'Promotion');
select tests.ok((select count(*) from public.agents) = 4, 'les RH voient toutes les fiches');
select tests.logout();
create temp table j as select tests.create_user('Jean', '400000000000000077') as id;
select tests.ok((select status from public.profiles where id = (select id from j)) = 'pending', 'sans autorisation, le nouvel employé reste en attente d''approbation');

select tests.ok((select changes ? 'grade_id' and changes ? 'phone' and changes -> 'phone' ->> 'avant' = '0612345678'
  from public.agent_history where agent_id = (select newbie from a) and action = 'modification'),
  'historique : anciennes et nouvelles valeurs conservées avec le motif');
select tests.ok((select grade_id = (select id from public.grades where name = 'Responsable service de la protection')
  from public.profiles where id = (select id from n)), 'le grade du compte suit la fiche RH');

-- Confidentialité
select tests.login((select id from n));
select tests.ok((select count(*) from public.agents) = 1, 'un agent ne voit que sa propre fiche');
select tests.ok((select count(*) from public.agent_directory()) = 4, 'l''annuaire (sans coordonnées) est accessible aux agents');
select tests.throws($$select public.rh_agent_save(null, '{"last_name":"A","first_name":"B","discord_id":"400000000000000088"}', false, null)$$,
  'un agent ne peut pas créer de fiche', '42501');
select tests.logout();
select tests.login((select other from u));
select tests.ok((select count(*) from public.agents) = 0, 'sans rh.read, aucune donnée personnelle des agents');
select tests.ok((select count(*) from public.agent_history) = 0, '… ni d''historique RH');
select tests.logout();

-- Départ : fiche conservée, accès révoqué
select tests.login((select admin from u));
select public.rh_agent_departure((select newbie from a), current_date, 'Démission', true);
select tests.logout();
select tests.ok((select departure_date is not null from public.agents where id = (select newbie from a)), 'le départ conserve la fiche');
select tests.ok((select status from public.profiles where id = (select id from n)) = 'revoked', 'l''accès de l''agent parti est révoqué');
select tests.throws($$delete from public.agents where id = (select newbie from a)$$, 'une fiche agent ne peut pas être supprimée', '42501');
select tests.ok((select count(*) from public.user_permissions where user_id = (select admin from u)
  and permission_code in ('rh.read', 'rh.write', 'finance.read', 'finance.rules')) = 4,
  'l''administrateur initial peut gérer le personnel et régler la fiscalité');
