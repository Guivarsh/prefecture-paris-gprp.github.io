-- Demandes d'accès de dirigeants déjà enregistrés : affichage de l'entreprise et acceptation en PDG
create temp table u as select tests.create_user('Gestion', '100000000000000101') as mgr, tests.create_user('Agent', '100000000000000102') as ag,
  tests.create_user('Patron', '100000000000000103') as boss, tests.create_user('Inconnu', '100000000000000104') as other;
grant select on u to authenticated;
select tests.approve((select mgr from u), array['companies.manage']);
select tests.approve((select ag from u), array[]::text[]);
select tests.login((select mgr from u));
select public.company_create('Bar du Port', 'Bar', '100000000000000103', 'Paul PATRON', 'aucune', null, 'Tests');
select tests.ok((select count(*) from public.company_access_requests()) = 1, 'un dirigeant connu sans formulaire apparaît dans les demandes');
select tests.ok((select companies->0->>'name' from public.company_access_requests()) = 'Bar du Port', 'l''entreprise dont il est déjà PDG est indiquée');
select tests.ok((select count(*) from public.pending_company_links() where profile_id = (select boss from u)) = 1, 'lien visible pour la page Comptes');
select tests.throws($$select public.company_access_approve((select other from u), null)$$, 'personne sans entreprise refusée', '22023');
select public.company_access_approve((select boss from u), null);
select tests.logout();
select tests.ok((select status = 'approved' and access_kind = 'entreprise' and company_name = 'Bar du Port' from public.profiles where id = (select boss from u)),
  'compte approuvé en dirigeant d''entreprise');
select tests.ok(not exists (select 1 from public.agents a join public.profiles p on p.discord_id = a.discord_id where p.id = (select boss from u)),
  'aucune fiche agent créée pour un PDG');
select tests.ok((select count(*) from public.notifications where user_id = (select boss from u) and title = 'Votre accès entreprise a été approuvé') = 1, 'le PDG est notifié');
select tests.login((select mgr from u));
select tests.ok((select count(*) from public.company_access_requests()) = 0, 'la demande acceptée disparaît');
select tests.logout();
select tests.login((select ag from u));
select tests.throws($$select public.company_access_approve((select other from u), null)$$, 'réservé aux gestionnaires', '42501');
select tests.ok((select count(*) from public.pending_company_links()) = 0, 'liens invisibles sans permission');
select tests.logout();
