-- Contrôles après import réel de la sauvegarde (exécuté si IMPORT_BACKUP est défini).
select tests.ok((select count(*) from public.legacy_records) = 2123, 'les 2 123 documents de la sauvegarde sont conservés bruts');
select tests.ok((select count(*) from public.companies) = 20, '20 entreprises importées');
select tests.ok((select bool_and(code ~ '^ENT-[0-9]{6}$') from public.companies), 'identifiants stables ENT-xxxxxx');
select tests.ok((select count(*) from public.company_leaders where ended_at is null) = 20, 'un dirigeant actuel par entreprise');
select tests.ok((select count(*) from public.tax_declarations) = 91, '91 déclarations importées (1 sans entreprise identifiable, signalée)');
select tests.ok((select count(*) from public.tax_assessments) = (select count(*) from public.legacy_records r
  join public.tax_declarations d on d.legacy_id = r.doc_id where r.collection = 'decisions' and r.data ->> 'statut' in ('validee', 'payee')),
  'un bulletin par décision validée ou payée dont la déclaration est rattachée');
select tests.ok((select count(*) from public.company_payments where assessment_id is not null) = (select count(*) from public.legacy_records r
  join public.tax_declarations d on d.legacy_id = r.doc_id where r.collection = 'decisions' and r.data ->> 'statut' = 'payee'
  and (r.data ->> 'montant')::bigint > 0), 'un paiement par décision payée non nulle');
select tests.ok((select count(*) from public.tax_assessments where status = 'payee') = (select count(*) from public.legacy_records r
  join public.tax_declarations d on d.legacy_id = r.doc_id where r.collection = 'decisions' and r.data ->> 'statut' = 'payee'),
  'statuts de paiement conservés');
select tests.ok((select count(*) from public.tax_declarations where status = 'rejected') = 2, '2 déclarations rejetées conservées');
select tests.ok((select count(*) from public.tax_declarations where rectificative and supersedes_id is not null) >= 2, 'liens de rectification conservés');
select tests.ok((select count(*) from public.tax_declarations where late and maj_pct = 10) = 7
  and (select count(*) from public.tax_declarations where late) = (select count(*) from public.legacy_records
       where collection = 'declarations' and (data ->> 'enRetard')::boolean and coalesce(data ->> 'entrepriseId', '') <> ''),
  'retards et majorations (10 %, office 40 %) conservés à l''identique');
select tests.ok((select (params ->> 'majoration')::int = 10 and (params -> 'baremeIS' -> 5 ->> 'taux')::int = 45 from public.tax_rule_versions where source = 'import'),
  'barème et majoration importés sans modification');
select tests.ok((select value ->> 'horaires' = '21H – 23H' and value ? 'renouvellement' from public.settings_versions where key = 'contrats.modele'),
  'modèle de contrat conservé fidèlement');
select tests.ok((select count(*) from public.company_sanctions where kind = 'fermeture') = 2, '2 fermetures administratives');
select tests.ok((select count(*) from public.company_exemption_windows where source = 'import') >= 15, 'fenêtres d''exonération reconstituées');
-- Le montant total historique est inchangé (instantanés, pas de recalcul)
select tests.ok((select sum(total) from public.tax_declarations where legacy_id is not null)
  = (select sum((data ->> 'total')::bigint) from public.legacy_records where collection = 'declarations' and coalesce(data ->> 'entrepriseId', '') <> ''),
  'totaux historiques strictement identiques à la sauvegarde');
-- Un dirigeant importé ne voit que son entreprise
select tests.login(tests.create_user('Dirigeant importé', (select discord_id from public.company_leaders limit 1)));
select tests.ok((select count(*) from public.companies) >= 1 and (select count(*) from public.companies) < 20, 'le dirigeant importé accède à son seul espace');
select tests.ok((select count(*) from public.legacy_records) = 0, 'les données brutes ne sont pas visibles sans admin.legacy');
select tests.logout();
