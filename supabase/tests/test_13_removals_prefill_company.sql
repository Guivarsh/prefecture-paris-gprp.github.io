-- Suppressions, pré-remplissage des contrats, espace dirigeant
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Patron', '500000000000000001') as patron,
  tests.create_user('Agent', '400000000000000005') as agent;
grant select on u to authenticated;
select tests.approve((select admin from u), array['rh.write', 'rh.read', 'rh.contracts', 'admin.settings', 'companies.manage']);
select tests.approve((select agent from u), array[]::text[]);
create temp table k(a1 uuid, a2 uuid, g uuid, s uuid, c uuid, e uuid); grant all on k to authenticated;

select tests.login((select admin from u));
insert into k(a1) select public.rh_agent_save(null, jsonb_build_object('last_name', 'Vide', 'first_name', 'Fiche', 'discord_id', '400000000000000099',
  'grade_id', (select id from public.grades where name = 'Agent service de la protection')), false, null);
update k set a2 = public.rh_agent_save(null, jsonb_build_object('last_name', 'Kader', 'first_name', 'Amine', 'discord_id', '400000000000000005',
  'grade_id', (select id from public.grades where name = 'Agent service de la protection'), 'position', 'Agent de sécurité'), false, null);
-- Pré-remplissage : poste, taux du grade (3 300), horaires du modèle (21H – 23H)
select tests.ok((select p ->> 'poste' = 'Agent de sécurité' and (p ->> 'taux')::int = 3300 and p ->> 'horaires' = '21H – 23H' and p ->> 'nom' = 'Amine KADER'
  from (select public.contract_prefill((select a2 from k)) p) x), 'contrat pré-rempli : poste, paie du grade, horaires 21H – 23H');
select public.contract_create((select a2 from k), '{"nom":"Amine KADER","type":"CDI","poste":"Agent"}');
-- Suppression : réelle sans historique, retrait sinon
select tests.throws($$select public.rh_agent_remove((select a1 from k), '')$$, 'motif obligatoire', '22023');
select tests.ok(public.rh_agent_remove((select a1 from k), 'Erreur de saisie') = 'supprime', 'fiche sans historique : supprimée');
select tests.ok(public.rh_agent_remove((select a2 from k), 'Départ') = 'retire', 'fiche avec contrat : retirée des listes, historique conservé');
select tests.ok((select count(*) from public.agent_directory()) = 0, 'les fiches retirées disparaissent de l''annuaire');
select public.rh_agent_restore((select a2 from k));
update k set g = public.admin_upsert_grade(null, 'Grade inutilisé', null, 1, true), s = public.admin_upsert_service(null, 'inutile', 'Service inutilisé', null, true, 99);
select tests.ok(public.admin_remove_grade((select g from k)) = 'supprime' and public.admin_remove_service((select s from k)) = 'supprime', 'grade et service inutilisés supprimés');
select tests.ok(public.admin_remove_grade((select id from public.grades where name = 'Agent service de la protection')) = 'retire', 'grade utilisé : retiré, pas supprimé');
select tests.logout();
select tests.ok((select count(*) from public.agents where id = (select a1 from k)) = 0 and (select count(*) from public.agents where id = (select a2 from k)) = 1, 'état final des fiches');
select tests.throws($$delete from public.agents where id = (select a2 from k)$$, 'la suppression directe reste interdite', '42501');

-- Espace dirigeant
select tests.login((select admin from u));
update k set c = public.company_create('Garage', 'Auto', '500000000000000001', 'Patron', 'aucune', null, 't');
select tests.logout();
select tests.login((select patron from u));
update k set e = public.company_employee_upsert((select c from k), null, 'Salarié 1', null, 'Mécanicien', current_date);
select public.company_employee_set_salary((select e from k), 60000);
select tests.ok((select (o ->> 'weeklyPayroll')::int = 60000 and (o ->> 'activeEmployees')::int = 1 and o -> 'rules' ? 'baremeIS' from (select public.company_tax_overview((select c from k)) o) x),
  'le dirigeant voit sa situation fiscale, sa masse salariale et le barème');
select tests.ok((select count(*) from public.tax_rule_versions) >= 1, 'le dirigeant lit les règles fiscales en vigueur');
select tests.ok((select count(*) from public.agents) = 0, 'le dirigeant ne voit aucune donnée RH de la Préfecture');
select tests.logout();
select tests.login((select agent from u));
select tests.throws($$select public.company_tax_overview((select c from k))$$, 'un agent sans droit ne voit pas l''imposition d''une entreprise', '42501');
select tests.logout();
