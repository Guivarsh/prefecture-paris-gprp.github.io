-- Générateur de documents : modèles à balises personnalisables
create temp table u as select tests.create_user('Gestion', '100000000000000091') as adm, tests.create_user('Agent', '100000000000000092') as agent,
  tests.create_user('Autre', '100000000000000093') as other, tests.create_user('Rien', '100000000000000094') as none;
grant select on u to authenticated;
select tests.approve((select adm from u), array['docgen.manage', 'docgen.use']);
select tests.approve((select agent from u), array['docgen.use']);
select tests.approve((select other from u), array['docgen.use']);
select tests.approve((select none from u), array[]::text[]);
create temp table k(t uuid, v1 uuid, v2 uuid, d uuid); grant all on k to authenticated;
insert into storage.objects(bucket_id, name) values ('doc-templates', 'modeles/44444444-4444-4444-4444-444444444444.docx');
create temp table x as select
  '[{"key":"destinataire","label":"Destinataire","type":"texte","required":true},
    {"key":"motif","label":"Motif","type":"liste","options":["Convocation","Rappel"],"required":true},
    {"key":"date_rdv","label":"Date du rendez-vous","type":"date"},
    {"key":"montant","label":"Montant","type":"nombre"}]'::jsonb as fields,
  '{"{{destinataire}}":{"source":"champ","key":"destinataire"},"{{motif}}":{"source":"champ","key":"motif"},
    "{{date}}":{"source":"champ","key":"date_rdv"},"[MONTANT]":{"source":"champ","key":"montant"},
    "{{ref}}":{"source":"auto","key":"reference"},"{{signature}}":{"source":"auto","key":"signature_auteur"},"«Service»":{"source":"fixe","value":"Préfecture"}}'::jsonb as mapping,
  array['{{destinataire}}','{{motif}}','{{date}}','[MONTANT]','{{ref}}','{{signature}}','«Service»','{{inutile}}'] as tags;
grant select on x to authenticated;

select tests.login((select adm from u));
select tests.throws($$select public.doc_template_save(null, 'Convocation', null, 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64),
  (select tags from x), (select fields from x) || '[{"key":"oubli","label":"Case oubliée","type":"texte"}]', (select mapping from x), 'Création')$$,
  'une case doit être liée à une balise du document', '22023');
select tests.throws($$select public.doc_template_save(null, 'Convocation', null, 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64),
  (select tags from x), (select fields from x), (select mapping from x) || '{"{{absente}}":{"source":"champ","key":"motif"}}', 'Création')$$,
  'balise absente du document refusée', '22023');
select tests.throws($$select public.doc_template_save(null, 'Convocation', null, 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64),
  (select tags from x), '[{"key":"Mauvais Nom","label":"X","type":"texte"}]', '{}', 'Création')$$, 'identifiant de case invalide', '22023');
select tests.throws($$select public.doc_template_save(null, 'Convocation', null, 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64),
  (select tags from x), '[{"key":"m","label":"Motif","type":"liste","options":[]}]', '{"{{motif}}":{"source":"champ","key":"m"}}', 'Création')$$, 'liste vide refusée', '22023');
update k set t = null;
insert into k(v1) select public.doc_template_save(null, 'Convocation', 'Lettre de convocation', 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64),
  (select tags from x), (select fields from x), (select mapping from x), 'Création');
update k set t = (select template_id from public.doc_template_versions where id = (select v1 from k));
-- Nouvelle version : une case retirée (montant), une ajoutée (lieu) et liée.
update k set v2 = public.doc_template_save((select t from k), null, null, null, null, null, null,
  ((select fields from x) - 3) || '[{"key":"lieu","label":"Lieu","type":"texte","default":"Préfecture"}]',
  ((select mapping from x) - '[MONTANT]') || '{"[MONTANT]":{"source":"champ","key":"lieu"}}', 'Montant remplacé par le lieu');
select tests.ok((select version = 2 and tags = (select tags from x) from public.doc_template_versions where id = (select v2 from k)), 'nouvelle version, même fichier et mêmes balises');
select tests.throws($$update public.doc_template_versions set reason = 'x'$$, 'versions non modifiables', '42501');
select tests.logout();

select tests.login((select agent from u));
select tests.throws($$select public.doc_generate((select v1 from k), null, '{"destinataire":"M. X","motif":"Convocation"}')$$, 'ancienne version refusée', '40001');
select tests.throws($$select public.doc_generate((select v2 from k), null, '{"motif":"Convocation"}')$$, 'case obligatoire manquante', '22023');
select tests.throws($$select public.doc_generate((select v2 from k), null, '{"destinataire":"M. X","motif":"Autre"}')$$, 'choix hors liste refusé', '22023');
select tests.throws($$select public.doc_generate((select v2 from k), null, '{"destinataire":"M. X","motif":"Rappel","date_rdv":"30/11/2026"}')$$, 'date invalide refusée', '22023');
select tests.throws($$select public.doc_generate((select v2 from k), null, '{"destinataire":"M. X","motif":"Rappel","montant":"5"}')$$, 'case retirée refusée', '22023');
update k set d = public.doc_generate((select v2 from k), '  ', '{"destinataire":"M. Durand","motif":"Rappel","date_rdv":"2026-12-02","lieu":""}');
select tests.ok((select title = 'Convocation' and ref like 'DOC-%' and values = '{"destinataire":"M. Durand","motif":"Rappel","date_rdv":"2026-12-02"}'::jsonb
  from public.generated_documents where id = (select d from k)), 'document généré : titre par défaut, valeurs nettoyées');
select tests.throws($$select public.doc_template_save(null, 'X', null, 'modeles/44444444-4444-4444-4444-444444444444.docx', 'c.docx', repeat('c', 64), (select tags from x), '[]', '{}', 'x')$$,
  'gestion des modèles réservée', '42501');
select tests.logout();

select tests.login((select other from u));
select tests.ok((select count(*) from public.generated_documents) = 0, 'un autre utilisateur ne voit pas le document');
select tests.throws($$select public.doc_generated_delete((select d from k), null)$$, 'ni ne peut le retirer', '42501');
select tests.logout();
select tests.login((select none from u));
select tests.ok((select count(*) from public.doc_templates) = 0, 'sans permission : aucun modèle visible');
select tests.throws($$select public.doc_generate((select v2 from k), null, '{}')$$, 'sans permission : génération refusée', '42501');
select tests.logout();

select tests.login((select adm from u));
select tests.ok((select count(*) from public.generated_documents) = 1, 'le gestionnaire voit tous les documents');
select public.doc_template_archive((select t from k), true);
select tests.logout();
select tests.login((select agent from u));
select tests.throws($$select public.doc_generate((select v2 from k), null, '{"destinataire":"M. X","motif":"Rappel"}')$$, 'modèle archivé', 'P0002');
select public.doc_generated_delete((select d from k), 'Erreur de destinataire');
select tests.ok((select count(*) from public.generated_documents) = 0, 'document retiré par son auteur');
select tests.logout();
select tests.ok((select deleted_reason = 'Erreur de destinataire' from public.generated_documents where id = (select d from k)), 'retrait conservé dans l''historique');
