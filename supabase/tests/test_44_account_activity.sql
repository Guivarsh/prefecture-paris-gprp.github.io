-- Activité des comptes : présence, pages consultées, jamais connectés, accès réservé
create temp table u as select tests.create_user('Directeur', '100000000000000071') as boss, tests.create_user('Agent Actif', '400000000000000071') as agent;
grant select on u to authenticated;
select tests.approve((select boss from u), array['admin.activity', 'rh.write']);
select tests.approve((select agent from u), array[]::text[]);
update auth.users set last_sign_in_at = now() - interval '1 hour' where id = (select agent from u);

-- L'agent navigue
select tests.login((select agent from u));
select public.presence_ping('/paie', 'Paie › Saisie des heures', 'Android – Chrome', true);
select public.presence_ping('/paie', 'Paie › Saisie des heures', null, true);
select public.presence_ping('/calendrier', 'Préfecture › Calendrier', null, true);
select tests.throws($$select * from public.user_presence$$, 'présence illisible directement', '42501');
select tests.throws($$select * from public.admin_activity_list()$$, 'liste refusée sans admin.activity', '42501');
select tests.logout();
select tests.ok((select count(*) from public.page_views where user_id = (select agent from u)) = 2, 'historique : une ligne par page (pas à chaque signal)');

-- Agent connu jamais connecté
select tests.login((select boss from u));
select public.rh_agent_save(null, '{"last_name":"Fantome","first_name":"Paul","discord_id":"400000000000000072"}', false, null);
create temp table l as select * from public.admin_activity_list();
select tests.ok((select presence = 'en_ligne' and path = '/calendrier' and device = 'Android – Chrome' and last_login_at is not null
  from l where user_id = (select agent from u)), 'compte en ligne : page en cours, appareil, dernière connexion');
select tests.ok((select kind = 'jamais' and presence = 'jamais' and name = 'Paul FANTOME' from l where discord_id = '400000000000000072'),
  'agent sans compte : « ne s''est jamais connecté »');
select tests.ok(not exists (select 1 from l where kind = 'jamais' and discord_id = '400000000000000071'), 'un agent qui a un compte n''est pas « jamais connecté »');
select tests.ok(jsonb_array_length(public.admin_activity_detail((select agent from u)) -> 'pages') = 2, 'détail : pages consultées sur 24 h');
select tests.logout();

update public.user_presence set last_seen_at = now() - interval '5 minutes' where user_id = (select agent from u);
select tests.login((select boss from u));
select tests.ok((select presence from public.admin_activity_list() where user_id = (select agent from u)) = 'inactif', 'sans signal depuis 5 min : inactif');
select tests.logout();
