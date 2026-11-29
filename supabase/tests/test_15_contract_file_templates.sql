-- Modèles de contrat en fichier
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Agent', '400000000000000005') as agent,
  tests.create_user('Autre', '400000000000000006') as other, tests.create_user('Lecteur', '400000000000000007') as reader;
grant select on u to authenticated;
select tests.approve((select admin from u), array['rh.write', 'rh.contracts', 'rh.read']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array[]::text[]);
select tests.approve((select reader from u), array['rh.read']);
create temp table k(a uuid, t uuid, v1 uuid, v2 uuid, c uuid); grant all on k to authenticated;
insert into storage.objects(bucket_id, name) values ('contract-templates', 'modeles/11111111-1111-1111-1111-111111111111.docx');

select tests.login((select admin from u));
insert into k(a) select public.rh_agent_save(null, '{"last_name":"Kader","first_name":"Amine","discord_id":"400000000000000005"}', false, null);
select tests.throws($$select public.contract_file_template_save(null, 'CDI', 'modeles/22222222-2222-2222-2222-222222222222.docx', 'cdi.docx', repeat('a', 64), '{"{{nom}}"}', '{}', '{}', 'Import')$$,
  'fichier absent du stockage refusé', 'P0002');
select tests.throws($$select public.contract_file_template_save(null, 'CDI', '../evil.docx', 'cdi.docx', repeat('a', 64), '{"{{nom}}"}', '{}', '{}', 'Import')$$,
  'emplacement arbitraire refusé', '22023');
select tests.throws($$select public.contract_file_template_save(null, 'CDI', 'modeles/11111111-1111-1111-1111-111111111111.docx', 'cdi.docx', repeat('a', 64),
  '{"{{nom}}"}', '{"{{autre}}": {"source": "champ", "key": "nom"}}', '{}', 'Import')$$, 'balise absente du document refusée', '22023');
select tests.throws($$select public.contract_file_template_save(null, 'CDI', 'modeles/11111111-1111-1111-1111-111111111111.docx', 'cdi.docx', repeat('a', 64),
  '{"{{nom}}"}', '{"{{nom}}": {"source": "champ", "key": "password"}}', '{}', 'Import')$$, 'information inconnue refusée', '22023');
select tests.throws($$select public.contract_file_template_save(null, 'CDI', 'modeles/11111111-1111-1111-1111-111111111111.docx', 'cdi.docx', repeat('a', 64),
  '{"{{nom}}"}', '{"{{nom}}": {"source": "champ", "key": "nom"}}', '{"nom": "Faux"}', 'Import')$$, 'l''identité ne peut pas avoir de valeur par défaut', '22023');
update k set v1 = public.contract_file_template_save(null, 'CDI standard', 'modeles/11111111-1111-1111-1111-111111111111.docx', 'cdi.docx', repeat('a', 64),
  '{"{{nom}}","{prime}","[HORAIRES]"}', '{"{{nom}}": {"source": "champ", "key": "nom"}, "{prime}": {"source": "saisie", "key": "x_prime", "label": "Prime"},
   "[HORAIRES]": {"source": "champ", "key": "horaires"}}', '{"horaires": "20H – 22H", "x_prime": "150 €", "type": "CDD"}', 'Import du modèle');
update k set t = (select template_id from public.contract_file_template_versions where id = (select v1 from k));
-- Pré-remplissage : valeurs du modèle, identité de la fiche
select tests.ok((select p ->> 'horaires' = '20H – 22H' and p ->> 'x_prime' = '150 €' and p ->> 'type' = 'CDD' and p ->> 'nom' = 'Amine KADER'
  from (select public.contract_prefill((select a from k), (select v1 from k)) p) x), 'valeurs par défaut du modèle dans le formulaire');
select tests.ok((select public.contract_prefill((select a from k)) ->> 'horaires') = '21H – 23H', 'sans modèle fichier : horaires 21H – 23H');
-- Nouvelle version (même fichier, autre correspondance)
update k set v2 = public.contract_file_template_save((select t from k), null, null, null, null, null,
  '{"{{nom}}": {"source": "champ", "key": "nom"}, "[HORAIRES]": {"source": "fixe", "value": "21H – 23H"}}', '{}', 'Horaires fixes');
select tests.ok((select version = 2 and sha256 = repeat('a', 64) from public.contract_file_template_versions where id = (select v2 from k)), 'nouvelle version, même fichier');
select tests.throws($$update public.contract_file_template_versions set reason = 'x'$$, 'versions de modèle non modifiables', '42501');
-- Contrat sur modèle fichier
update k set c = public.contract_create((select a from k), '{"nom":"Amine KADER","type":"CDI","poste":"Agent","x_prime":"200 €"}', 'contrat', null, true, (select v1 from k));
select tests.ok((select template -> 'file' ->> 'sha256' = repeat('a', 64) and template -> 'file' -> 'mapping' ? '{prime}' and data ->> 'x_prime' = '200 €'
  from public.contract_versions where contract_id = (select c from k)), 'le contrat fige le fichier et la correspondance');
select tests.throws($$select public.contract_create((select a from k), '{"nom":"A","type":"CDI","poste":"P","x_Bad!":"1"}')$$, 'clé de saisie invalide refusée', '22023');
select public.contract_send((select c from k));
select public.contract_file_template_archive((select t from k), true);
select tests.throws($$select public.contract_create((select a from k), '{"nom":"A","type":"CDI","poste":"P"}', 'contrat', null, true, (select v2 from k))$$,
  'modèle archivé non utilisable', 'P0002');
select tests.logout();

-- Lecture du fichier modèle
set local role authenticated;
select tests.login((select agent from u));
select tests.ok((select count(*) from storage.objects where bucket_id = 'contract-templates') = 1, 'l''agent lit le modèle de son contrat présenté');
select tests.ok((select count(*) from public.contract_file_templates) = 0, 'l''agent ne voit pas la liste des modèles');
select tests.logout();
select tests.login((select other from u));
select tests.ok((select count(*) from storage.objects where bucket_id = 'contract-templates') = 0, 'un autre agent ne lit pas le modèle');
select tests.throws($$insert into storage.objects(bucket_id, name) values ('contract-templates', 'modeles/33333333-3333-3333-3333-333333333333.docx')$$,
  'dépôt de modèle refusé sans rh.contracts', '42501');
select tests.logout();
select tests.login((select reader from u));
select tests.throws($$select public.contract_file_template_save(null, 'X', 'modeles/11111111-1111-1111-1111-111111111111.docx', 'x.docx', repeat('a', 64), '{"{{nom}}"}', '{}', '{}', 'x')$$,
  'rh.read ne publie pas de modèle', '42501');
select tests.logout();
