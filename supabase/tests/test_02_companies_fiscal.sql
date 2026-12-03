-- §41 Entreprises et fiscalité
\ir fixtures/fiscal_cases.sql

-- 1. Moteur de calcul contre les déclarations réelles de la sauvegarde ----------
create temp table fiscal_results as
select c.n, c.same_bareme, c.expected,
  private.compute_declaration((select params from fiscal_params) || jsonb_build_object('baremeCotBase', c.cot_base),
    c.ca, c.charges, c.salaries, c.exo, c.maj_pct) as got
from fiscal_cases c;

select tests.ok((select count(*) from fiscal_results) = 90, '90 déclarations non estimées d''office à recalculer');
select tests.ok((select bool_and((got ->> 'resultat') = (expected ->> 'resultat')) from fiscal_results),
  'résultat = CA − charges − masse salariale sur toutes les déclarations');
select tests.ok((select bool_and((got ->> 'masse') = (expected ->> 'masse')) from fiscal_results),
  'masse salariale identique sur toutes les déclarations');
select tests.ok((select bool_and(abs((got ->> 'impot')::bigint - (expected ->> 'impot')::bigint) <= 1
                            and abs((got ->> 'cotisations')::bigint - (expected ->> 'cotisations')::bigint) <= 1
                            and abs((got ->> 'majoration')::bigint - (expected ->> 'majoration')::bigint) <= 1)
                 from fiscal_results where same_bareme),
  'impôt, cotisations et majoration à 1 € près (arrondis de l''ancienne application)');
select tests.ok((select count(*) from fiscal_results where same_bareme
                 and (got ->> 'total') = (expected ->> 'total')) >= 85,
  'au moins 85 totaux identiques à l''euro près');
select tests.ok((select count(*) from fiscal_results where not same_bareme) = 1
  and (select (got ->> 'impot') <> (expected ->> 'impot') from fiscal_results where not same_bareme),
  'la déclaration calculée avec l''ancien barème diffère : d''où l''import en instantané');

-- 2. Mise en place ------------------------------------------------------------
delete from public.tax_rule_versions; -- règles propres au test
insert into public.tax_rule_versions(version, params, reason, source)
select 1, params || '{"debutSuivi": "2020-S01", "delaiPaiementJours": 2, "majorationOffice": 40}'::jsonb,
  'Import de la sauvegarde', 'import' from fiscal_params;

create temp table u as select
  tests.create_user('Admin', '100000000000000001') as admin,
  tests.create_user('Fisc', '100000000000000002') as fisc,
  tests.create_user('Agent', '100000000000000003') as agent,
  tests.create_user('Patron A', '500000000000000001') as patron_a,
  tests.create_user('Patron B', '500000000000000002') as patron_b,
  tests.create_user('Invité', '500000000000000003') as guest;
grant select on u to authenticated;
select tests.approve((select admin from u), array['companies.manage', 'companies.sanctions', 'discord.manage']);
select tests.approve((select fisc from u), array['finance.read', 'finance.declarations', 'finance.payments']);
select tests.approve((select agent from u), array['calendar.write', 'security.visitors', 'rh.read']);
-- Les dirigeants restent « en attente » côté Préfecture : leur accès vient
-- uniquement de la relation explicite avec l'entreprise.

create temp table c(id uuid, id2 uuid);
grant all on c to authenticated;
select tests.login((select admin from u));
insert into c(id) select public.company_create('Garage Test', 'Automobile', '500000000000000001', 'Patron A', 'auto',
  private.period_add(private.period_of(now()), -4), 'test');
update c set id2 = public.company_create('Café Test', 'Restauration', '500000000000000001', 'Patron A', 'aucune', null, 'test');
select tests.ok((select code from public.companies where id = (select id from c)) ~ '^ENT-[0-9]{6}$',
  'identifiant stable ENT-000000 attribué');
select tests.throws($$select public.company_set_leader((select id from c), 'PatronPseudo', 'X', 'test')$$,
  'un pseudonyme Discord est refusé comme identifiant', '22023');
select tests.logout();

-- 3. Confidentialité financière ------------------------------------------------
select tests.login((select agent from u));
select tests.ok((select count(*) from public.companies) = 0, 'un agent sans permission financière ne voit aucune entreprise');
select tests.ok((select count(*) from public.tax_declarations) = 0, '… aucune déclaration');
select tests.ok((select count(*) from public.tax_rule_versions) = 0, '… aucun barème');
select tests.throws($$select public.declaration_preview((select id from c), '2026-S01', 1, 0, '[]')$$,
  '… et ne peut pas appeler le calcul fiscal', '42501');
select tests.throws($$select public.declaration_submit((select id from c), '2026-S01', 1, 0, '[]', 'x')$$,
  '… ni déposer une déclaration', '42501');
select tests.logout();

select tests.login((select guest from u));
select tests.ok((select count(*) from public.my_companies()) = 0, 'un compte sans relation n''a aucune entreprise');
select tests.ok((select count(*) from public.companies) = 0, 'il ne lit aucune entreprise par l''API directe');
select tests.logout();

-- 4. Dirigeant de plusieurs entreprises, dépôt, doublon, retard ---------------
select tests.login((select patron_a from u));
select tests.ok((select count(*) from public.my_companies()) = 2, 'un dirigeant peut diriger plusieurs entreprises');
create temp table periods as select
  (public.declaration_period_info() ->> 'period') as cur,
  private.period_add(public.declaration_period_info() ->> 'period', -3) as old;
grant select on periods to authenticated;
select tests.ok((select (public.declaration_period_info() ->> 'deadline')::timestamptz
   = private.period_deadline((select cur from periods), 2)), 'échéance = mardi 23:59 (Europe/Paris) de la semaine suivante');
select tests.throws($$select public.declaration_submit((select id from c), private.period_add((select cur from periods), 1),
  100, 0, '[]', 'Patron A')$$, 'impossible de déclarer une semaine non close', '22023');

create temp table d(cur uuid, old uuid, rect uuid);
grant all on d to authenticated;
insert into d(cur) select public.declaration_submit((select id from c), (select cur from periods), 500000, 100000,
  '[{"nom":"Salarié 1","salaire":60000},{"nom":"Salarié 2","salaire":130000}]', 'Patron A');
select tests.throws($$select public.declaration_submit((select id from c), (select cur from periods), 1, 0, '[]', 'Patron A')$$,
  'pas de doublon pour une même entreprise et une même période', '23505');
update d set old = public.declaration_submit((select id from c), (select old from periods), 300000, 0, '[]', 'Patron A');
select tests.logout();

select tests.ok((select late = false and maj_pct = 0 from public.tax_declarations where id = (select cur from d))
  or now() >= private.period_deadline((select cur from periods), 2), 'dépôt dans les délais sans majoration');
select tests.ok((select late and maj_pct = 10 and majoration = round((impot + cotisations) * 0.10)
  from public.tax_declarations where id = (select old from d)), 'dépôt tardif : majoration configurée de 10 %');
select tests.ok((select (exoneration ->> 'rang')::int = 1 and (exoneration ->> 'tauxIS')::numeric = 85
  from public.tax_declarations where id = (select old from d)), 'exonération de démarrage appliquée au rang 1 (mode auto)');
select tests.ok((select exoneration is null from public.tax_declarations where id = (select cur from d)),
  'pas d''exonération au-delà de la 3e période');
select tests.ok((select count(*) from public.company_exemption_windows where company_id = (select id from c)) = 1,
  'fenêtre d''exonération ouverte et historisée');
select tests.ok((select resultat = 500000 - 100000 - 190000 from public.tax_declarations where id = (select cur from d)),
  'résultat calculé côté serveur');
select tests.ok((select (detail -> 'cot' -> -1 ->> 'libelle') = 'Surtaxe infraction' from public.tax_declarations
  where id = (select cur from d)), 'surtaxe de 80 % au-delà de 120 000 € appliquée par salarié');
select tests.throws($$update public.tax_declarations set total = 0 where id = (select cur from d)$$,
  'une déclaration déposée est immuable (même pour un superutilisateur)', '42501');
select tests.throws($$delete from public.tax_declarations where id = (select cur from d)$$,
  'une déclaration ne peut pas être supprimée', '42501');

-- 5. Rectificative, validation, bulletin, paiement -----------------------------
select tests.login((select patron_a from u));
update d set rect = public.declaration_submit((select id from c), (select cur from periods), 450000, 100000,
  '[{"nom":"Salarié 1","salaire":60000}]', 'Patron A', 'Correction', false, (select cur from d));
select tests.logout();
select tests.ok((select status from public.tax_declarations where id = (select cur from d)) = 'superseded',
  'la déclaration rectifiée est conservée (remplacée)');
select tests.ok((select rectificative and version = 2 and supersedes_id = (select cur from d)
  from public.tax_declarations where id = (select rect from d)), 'la rectificative est une nouvelle version liée');

select tests.login((select fisc from u));
select tests.throws($$select public.declaration_review((select rect from d), false, '')$$, 'rejet sans motif refusé', '22023');
create temp table a as select public.declaration_review((select rect from d), true, 'ok') as id;
grant select on a to authenticated;
select tests.ok((select status = 'a_payer' and amount = (select total from public.tax_declarations where id = (select rect from d))
  from public.tax_assessments where id = (select id from a)), 'bulletin d''imposition émis automatiquement');
select public.payment_record((select id from c), (select id from a), null,
  (select amount from public.tax_assessments where id = (select id from a)), 'virement', null, 'pay-1');
select public.payment_record((select id from c), (select id from a), null, 1, 'virement', null, 'pay-1');
select tests.ok((select count(*) from public.company_payments where idempotency_key = 'pay-1') = 1,
  'double soumission d''un paiement ignorée (idempotence)');
select tests.logout();
select tests.ok((select status from public.tax_assessments where id = (select id from a)) = 'payee', 'bulletin soldé');
select tests.throws($$update public.tax_assessments set amount = 1 where id = (select id from a)$$,
  'un bulletin émis est immuable', '42501');

-- 6. Salariés : départ sans suppression ---------------------------------------
select tests.login((select patron_a from u));
create temp table e as select public.company_employee_upsert((select id from c), null, 'Salarié 1', null, 'Mécanicien', current_date - 30) as id;
grant select on e to authenticated;
select public.company_employee_leave((select id from e), current_date, 'Démission');
select tests.ok((select left_at is not null from public.company_employees where id = (select id from e)),
  'le salarié sortant passe en ancien salarié');
select tests.logout();

-- 7. Changement de dirigeant ---------------------------------------------------
select tests.login((select admin from u));
select public.company_set_leader((select id from c), '500000000000000002', 'Patron B', 'Rachat de l''entreprise');
select tests.logout();

select tests.ok((select count(*) from public.company_leaders where company_id = (select id from c)) = 2,
  'l''historique des dirigeants est conservé');
select tests.ok((select ended_at is not null and end_reason = 'Rachat de l''entreprise' from public.company_leaders
  where company_id = (select id from c) and discord_id = '500000000000000001'), 'le mandat de l''ancien dirigeant est clos');

select tests.login((select patron_a from u));
select tests.ok((select count(*) from public.my_companies()) = 1, 'l''ancien dirigeant perd l''entreprise cédée…');
select tests.ok((select count(*) from public.tax_declarations where company_id = (select id from c)) = 0,
  '… et n''en lit plus aucune donnée');
select tests.ok((select count(*) from public.companies where id = (select id2 from c)) = 1,
  '… mais conserve l''accès à son autre entreprise (droits vérifiés entreprise par entreprise)');
select tests.throws($$select public.declaration_submit((select id from c), (select cur from periods), 1, 0, '[]', 'A')$$,
  'l''ancien dirigeant ne peut plus déclarer', '42501');
select tests.logout();

select tests.login((select patron_b from u));
select tests.ok((select count(*) from public.tax_declarations where company_id = (select id from c)) = 3,
  'le nouveau dirigeant accède au même espace et à tout l''historique des déclarations');
select tests.ok((select count(*) from public.tax_assessments where company_id = (select id from c)) = 1,
  '… aux bulletins historiques');
select tests.ok((select count(*) from public.company_employees where company_id = (select id from c) and left_at is not null) = 1,
  '… et aux anciens salariés');
select tests.ok((select declarant_name from public.tax_declarations where id = (select rect from d)) = 'Patron A',
  'les anciennes déclarations restent attribuées à leur contexte historique');
select tests.logout();

-- 8. Accès exceptionnel et retrait --------------------------------------------
select tests.login((select admin from u));
create temp table x as select public.company_grant_access((select id from c), '500000000000000003', now() + interval '1 day', 'Expert-comptable') as id;
grant select on x to authenticated;
select tests.logout();
select tests.login((select guest from u));
select tests.ok((select count(*) from public.companies) = 1, 'accès exceptionnel accordé par l''administration');
select tests.logout();
select tests.login((select admin from u));
select public.company_revoke_access((select id from x), 'Fin de mission');
select tests.logout();
select tests.login((select guest from u));
select tests.ok((select count(*) from public.companies) = 0, 'retrait d''accès effectif immédiatement');
select tests.logout();

-- 9. Suspension du compte d'un dirigeant ---------------------------------------
update public.profiles set status = 'suspended' where id = (select patron_b from u);
select tests.login((select patron_b from u));
select tests.ok((select count(*) from public.companies) = 0, 'un compte suspendu perd l''accès à ses entreprises');
select tests.logout();

-- 10. File Discord -------------------------------------------------------------
select tests.ok((select count(*) from public.discord_outbox where event_type = 'bulletin_emis') = 0
  and (select bool_and(image_status = 'pending') from public.tax_assessments), 'avis : image à produire avant l''annonce Discord');
set role service_role;
select public.assessment_image_result(id, company_id || '/avis/' || ref || '-a_payer.png', null) from public.tax_assessments;
reset role;
select tests.ok((select count(*) from public.discord_outbox where event_type = 'bulletin_emis' and payload -> 'attachment' ->> 'bucket' = 'company-files') = 1,
  'événement Discord « bulletin émis » en file d''attente, avis en image joint');
select tests.ok((select count(*) from public.discord_outbox where message ~ '[0-9]{4,} ?€') = 0,
  'aucun montant financier dans les messages Discord');
select tests.ok((select recipient_discord_id is null from public.discord_outbox where event_type = 'bulletin_emis'),
  'le destinataire n''est pas figé à l''enqueue (résolu à l''envoi)');
select tests.login((select fisc from u));
select tests.ok((select count(*) from public.discord_outbox) = 0, 'la file Discord n''est visible qu''avec discord.manage');
select tests.logout();
select tests.ok((select count(*) from public.audit_log where entity in ('tax_declarations', 'companies', 'tax_assessments')) >= 6,
  'actions fiscales et changements de dirigeant audités');
