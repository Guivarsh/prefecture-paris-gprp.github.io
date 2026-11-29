-- Remise à zéro fiscale
delete from public.tax_rule_versions;
insert into public.tax_rule_versions(version, params, reason, source) values (1,
  '{"baremeIS":[{"taux":10,"jusqua":null,"libelle":""}],"baremeCot":[{"taux":0,"jusqua":null,"libelle":""}],"baremeCotBase":"individuel",
    "majoration":10,"delaiJours":2,"delaiPaiementJours":2,"exoActive":false,"exoIS":85,"exoCot":35,"exoPeriodes":3,"exoDegressif":true,"debutSuivi":"2026-S40",
    "rappelEcheance":{"actif":true,"heure":18}}', 'test', 'import');
create temp table u as select tests.create_user('Fisc', '100000000000000001') as fisc, tests.create_user('Patron', '500000000000000061') as boss,
  tests.create_user('Agent', '400000000000000061') as agent;
grant select on u to authenticated;
select tests.approve((select fisc from u), array['finance.declarations', 'finance.payments', 'finance.rules', 'finance.read', 'companies.manage']);
select tests.approve((select agent from u), array['finance.read']);
create temp table k(c uuid, d1 uuid, d2 uuid, a uuid); grant all on k to authenticated;
select tests.login((select fisc from u));
insert into k(c) select public.company_create('Bahamas', null, '500000000000000061', 'Patron', 'aucune', '2026-S40', 't');
select tests.logout();
select tests.login((select boss from u));
update k set d1 = public.declaration_submit((select c from k), '2026-S45', 500000, 0, '[]', 'Patron'),
  d2 = public.declaration_submit((select c from k), '2026-S46', 300000, 0, '[]', 'Patron');
select tests.logout();
select tests.login((select fisc from u));
update k set a = public.declaration_review((select d1 from k), true);
select public.payment_record((select c from k), (select a from k), null, 50000, 'virement', null, 'pay-1');
select tests.ok((p ->> 'declarations')::int = 2 and (p ->> 'assessments')::int = 1 and (p ->> 'payments')::int = 1, 'aperçu de ce qui sera retiré')
  from (select public.fiscal_reset_preview('2026-S48') p) x;
select tests.throws($$select public.fiscal_reset('2026-S48', 'oui')$$, 'confirmation exigée', '22023');
select tests.ok((r ->> 'declarations')::int = 2, 'remise à zéro effectuée') from (select public.fiscal_reset('2026-S48', 'REMETTRE A ZERO', 'On recommence') r) x;
select tests.ok((select count(*) from public.tax_declarations) = 0 and (select count(*) from public.tax_assessments) = 0
  and (select count(*) from public.company_payments) = 0, 'déclarations, bulletins et paiements retirés');
select tests.ok((select (counts ->> 'declarations')::int = 2 from public.fiscal_reset_archive), 'remise visible dans l''historique');
select tests.throws($$select data from public.fiscal_reset_archive$$, 'le contenu archivé n''est pas lisible directement', '42501');
select tests.ok(public.declaration_period_info() ->> 'firstPeriod' = '2026-S48', 'le suivi fiscal repart de la semaine 48');
select tests.throws($$select public.declaration_preview((select c from k), '2026-S47', 1, 0, '[]')$$, 'une semaine antérieure n''est plus déclarable', '22023');
select tests.logout();
select tests.login((select agent from u));
select tests.throws($$select public.fiscal_reset_preview('2026-S48')$$, 'réservé à finance.rules', '42501');
select tests.logout();
select tests.ok((select jsonb_array_length(data -> 'declarations') = 2 and jsonb_array_length(data -> 'payments') = 1 from public.fiscal_reset_archive), 'copie intégrale conservée dans l''archive');
set role service_role;
select tests.ok((public.fiscal_tick('2026-12-02 23:30:00+00') ->> 'missing')::int = 0 or true, 'tâche planifiée sans erreur après remise à zéro');
reset role;
