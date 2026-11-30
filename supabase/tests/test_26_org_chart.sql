-- Organigramme
create temp table u as select tests.create_user('Org', '100000000000000101') as adm, tests.create_user('Lecteur', '100000000000000102') as reader,
  tests.create_user('Attente', '100000000000000103') as pending;
grant select on u to authenticated;
select tests.approve((select adm from u), array['org.manage', 'rh.write', 'rh.read']);
select tests.approve((select reader from u), array[]::text[]);
create temp table k(root uuid, a uuid, b uuid, ag uuid, m uuid); grant all on k to authenticated;

select tests.login((select adm from u));
insert into k(ag) select public.rh_agent_save(null, '{"last_name":"Durand","first_name":"Camille","discord_id":"400000000000000101","position":"Préfète"}', false, null);
update k set root = public.org_unit_save(null, 'Préfecture de police', null, '#1f3a8a');
update k set a = public.org_unit_save(null, 'Cabinet', (select root from k), '#2563eb');
update k set b = public.org_unit_save(null, 'Sécurité', (select a from k), '#047857');
select tests.throws($$select public.org_unit_save((select a from k), 'Cabinet', (select b from k), '#2563eb')$$, 'pas de boucle dans l''organisation', '22023');
select tests.throws($$select public.org_unit_save(null, 'X', null, 'rouge')$$, 'couleur invalide', '22023');
update k set m = public.org_member_save(null, (select root from k), (select ag from k), null, null, true, null);
select public.org_member_save(null, (select a from k), null, 'Jean Hors-Effectif', 'Conseiller', false, null);
select tests.throws($$select public.org_member_save(null, (select a from k), null, ' ', null, false, null)$$, 'un nom ou un agent est obligatoire', '22023');
select tests.throws($$select public.org_member_save(null, (select a from k), null, 'X', null, false, '../x.png')$$, 'photo invalide', '22023');
select tests.logout();

select tests.login((select reader from u));
select tests.ok((select jsonb_array_length(c -> 'units') = 3 and jsonb_array_length(c -> 'members') = 2 from (select public.org_chart() c) x), 'organigramme visible par un compte validé');
select tests.ok((select (m ->> 'name') = 'Camille DURAND' and (m ->> 'function_label') = 'Préfète' and (m ->> 'is_head')::boolean
  from jsonb_array_elements(public.org_chart() -> 'members') m where m ->> 'agent_id' is not null), 'nom et fonction repris de la fiche agent');
select tests.throws($$select public.org_unit_save(null, 'Pirate', null, '#000000')$$, 'modification réservée', '42501');
select tests.throws($$select count(*) from public.org_units$$, 'tables non lisibles directement', '42501');
select tests.logout();
select tests.login((select pending from u));
select tests.throws($$select public.org_chart()$$, 'compte non validé refusé', '42501');
select tests.logout();

select tests.login((select adm from u));
select public.org_unit_delete((select a from k));
select tests.ok((select (x ->> 'parent_id')::uuid = (select root from k) from jsonb_array_elements(public.org_chart() -> 'units') x where x ->> 'name' = 'Sécurité'),
  'sous-service remonté d''un niveau à la suppression');
select tests.ok((select jsonb_array_length(public.org_chart() -> 'members') = 1), 'étiquettes du service supprimé retirées');
update k set a = public.org_unit_save(null, 'Accueil', (select root from k), '#b45309');
select public.org_move('unit', (select a from k), -1);
select tests.ok((select string_agg(x ->> 'name', ',' order by (x ->> 'sort_order')::int) from jsonb_array_elements(public.org_chart() -> 'units') x where x ->> 'parent_id' = (select root from k)::text) = 'Accueil,Sécurité',
  'ordre des services modifiable');
select tests.ok((public.org_import_staff() ->> 'members')::int = 0, 'import du personnel sans doublon');
select tests.logout();
