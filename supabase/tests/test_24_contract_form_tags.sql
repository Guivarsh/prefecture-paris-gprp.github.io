-- Contrat de travail à balises : date de signature et formulaire
create temp table u as select tests.create_user('Admin', '100000000000000081') as admin;
grant select on u to authenticated;
select tests.approve((select admin from u), array['rh.write', 'rh.contracts', 'rh.read']);
create temp table k(a uuid, v uuid, c uuid); grant all on k to authenticated;
insert into storage.objects(bucket_id, name) values ('contract-templates', 'modeles/33333333-3333-3333-3333-333333333333.docx');
select tests.login((select admin from u));
insert into k(a) select public.rh_agent_save(null, '{"last_name":"Dupont","first_name":"Jean","discord_id":"400000000000000081","phone":"555-0100"}', false, null);
update k set v = public.contract_file_template_save(null, 'Contrat de travail', 'modeles/33333333-3333-3333-3333-333333333333.docx', 'contrat.docx', repeat('b', 64),
  '{"{{datesignature}}","[insérer réponse]","{{duree}}","{{reference}}","{{signature}}"}',
  '{"{{datesignature}}": {"source": "champ", "key": "dateSignature"}, "[insérer réponse]": {"source": "champ", "key": "dateSignature"},
    "{{duree}}": {"source": "champ", "key": "heures"}, "{{reference}}": {"source": "champ", "key": "ref"}, "{{signature}}": {"source": "champ", "key": "signatureAgent"}}',
  '{}', 'Modèle officiel');
select tests.ok(public.contract_prefill((select a from k), (select v from k)) ->> 'dateSignature' = to_char(now() at time zone 'Europe/Paris', 'YYYY-MM-DD'),
  'date de signature pré-remplie au jour même');
select tests.ok(public.contract_prefill((select a from k), (select v from k)) ->> 'telephone' = '555-0100', 'téléphone repris de la fiche agent');
update k set c = public.contract_create((select a from k), '{"nom":"Jean DUPONT","type":"CDI","poste":"Agent","dateSignature":"2026-12-02","heures":20}', 'contrat', null, true, (select v from k));
select tests.ok((select data ->> 'dateSignature' = '2026-12-02' from public.contract_versions where contract_id = (select c from k)), 'date de signature enregistrée');
select tests.throws($$select public.contract_create((select a from k), '{"nom":"Jean DUPONT","type":"CDI","poste":"Agent","signatureAgent":"faux"}', 'contrat', null, true, null)$$,
  'la signature n''est jamais saisie', '22023');
select tests.logout();
