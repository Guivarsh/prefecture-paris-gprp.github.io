-- §10 / §41 Heures et paie
create temp table u as select
  tests.create_user('Paie', '100000000000000010') as paie,
  tests.create_user('Agent', '400000000000000005') as agent,
  tests.create_user('Autre', '400000000000000006') as other;
grant select on u to authenticated;
select tests.approve((select paie from u), array['paie.hours', 'paie.read', 'paie.validate', 'paie.pay', 'paie.rules', 'rh.write', 'rh.read']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array[]::text[]);

-- Formule vérifiée sur des lignes réelles de la sauvegarde (S47)
select tests.ok((private.compute_pay((select params from public.pay_rule_versions where version = 1), 11.2, 4000, 0, 0) ->> 'brut')::int = 48550,
  'ligne réelle : 11,2 h × 4 000 + prime présence moyenne = 48 550');
select tests.ok((private.compute_pay((select params from public.pay_rule_versions where version = 1), 3.4, 3700, 0, 0) ->> 'brut')::int = 12580,
  'ligne réelle : 3,4 h × 3 700 = 12 580 (sans prime)');
select tests.ok((select (c ->> 'heuresPayees')::numeric = 20 and (c ->> 'prime')::int = 5000 and (c ->> 'brut')::int = 99000
  from (select private.compute_pay((select params from public.pay_rule_versions where version = 1), 30.7, 4700, 0, 0) c) x),
  'plafond de 20 h payées, prime « présence haute » sur les heures réelles');
select tests.ok((private.compute_pay((select params from public.pay_rule_versions where version = 1), 20, 5000, 10000, 0) ->> 'plafonne')::boolean,
  'plafond de paie de 100 000 € appliqué');
select tests.ok((select count(*) from jsonb_array_elements((select params -> 'grades' from public.pay_rule_versions where version = 1))) = 16,
  'taux des 16 grades de la sauvegarde');

create temp table k(agent uuid, other_agent uuid, slip uuid, slip2 uuid); grant all on k to authenticated;
select tests.login((select paie from u));
insert into k(agent) select public.rh_agent_save(null, jsonb_build_object('last_name', 'Kader', 'first_name', 'Amine', 'discord_id', '400000000000000005',
  'grade_id', (select id from public.grades where name = 'Agent service de la protection')), false, null);
update k set other_agent = public.rh_agent_save(null, jsonb_build_object('last_name', 'Petit', 'first_name', 'Jean', 'discord_id', '400000000000000006'), false, null);
select public.pay_set_hours((select agent from k), '2026-S47', 12, null, 2000, 'Mission exceptionnelle', 0, null, null);
select tests.throws($$select public.pay_set_hours((select agent from k), '2026-S47', 13)$$, 'modifier une saisie exige un motif', '22023');
select public.pay_set_hours((select agent from k), '2026-S47', 13, null, 2000, 'Mission exceptionnelle', 500, 'Retard', 'Oubli d''une heure');
select public.pay_set_hours((select other_agent from k), '2026-S47', 5);
select tests.throws($$select public.pay_set_hours((select agent from k), '2026-S47', 200, null, 0, null, 0, null, 'x')$$, 'heures hors bornes refusées', '23514');
-- Aperçu détaillé avant validation
select tests.ok((select (calc ->> 'brut')::int = 13 * 3300 + 3750 + 2000 - 500 and rate_source = 'grade Agent service de la protection'
  from public.pay_preview('2026-S47') where agent_id = (select agent from k)), 'aperçu : taux du grade, prime, bonus et retenue détaillés');
select tests.throws($$select public.pay_validate('2026-S47', array[(select other_agent from k)])$$, 'validation impossible sans taux applicable', '22023');
select public.pay_validate('2026-S47', array[(select agent from k)]);
update k set slip = (select id from public.payslips where agent_id = (select agent from k));
select tests.ok((select status = 'valide' and amount = 13 * 3300 + 3750 + 2000 - 500 and snapshot ->> 'tauxSource' like 'grade%' from public.payslips where id = (select slip from k)),
  'bulletin validé avec instantané du calcul');
select tests.throws($$select public.pay_set_hours((select agent from k), '2026-S47', 15, null, 0, null, 0, null, 'x')$$, 'saisie verrouillée après validation', '22023');
-- Changement de taux : l'ancien bulletin ne bouge pas
select public.pay_rules_publish(jsonb_build_object('grades', (select jsonb_agg(case when g ->> 'grade' = 'Agent service de la protection'
  then g || '{"taux": 3600}' else g end) from jsonb_array_elements((select params -> 'grades' from public.pay_rule_versions where version = 1)) g)), 'Revalorisation');
select tests.ok((select amount from public.payslips where id = (select slip from k)) = 13 * 3300 + 3750 + 2000 - 500,
  'changement de taux : les anciens montants sont conservés');
select tests.throws($$select public.pay_rules_publish('{"primes":[{"nom":"","heures":1,"montant":1}]}', 'x')$$, 'règle de paie invalide refusée', '22023');
-- Correction historisée
update k set slip2 = public.pay_correct((select slip from k), 14, 0, null, 0, null, 'Heure de service non comptée');
select tests.ok((select status from public.payslips where id = (select slip from k)) = 'remplace', 'la version corrigée remplace l''ancienne, conservée');
select tests.ok((select version = 2 and amount = 14 * 3300 + 3750 and (snapshot ->> 'taux')::int = 3300 from public.payslips where id = (select slip2 from k)),
  'la correction garde le taux d''origine (pas de rétroactivité)');
select public.pay_mark_paid(array[(select slip2 from k)]);
select tests.ok((select status = 'paye' and paid_at is not null from public.payslips where id = (select slip2 from k)), 'paiement enregistré');
select tests.logout();
select tests.throws($$update public.payslips set amount = 1 where id = (select slip2 from k)$$, 'un bulletin est immuable', '42501');
select tests.ok((select count(*) from public.pay_hours_history) = 3 and (select count(*) from public.pay_hours_history where before is not null and reason = 'Oubli d''une heure') = 1,
  'historique des saisies d''heures (valeurs avant/après et motif)');

-- Confidentialité
select tests.login((select agent from u));
select tests.ok((select count(*) from public.payslips) = 2, 'l''agent consulte ses bulletins (toutes versions)');
select tests.ok((select count(*) from public.pay_hours) = 1, '… et ses heures');
select tests.throws($$select * from public.pay_preview('2026-S47')$$, 'l''agent n''accède pas aux calculs des autres', '42501');
select tests.logout();
select tests.login((select other from u));
select tests.ok((select count(*) from public.payslips) = 0, 'un autre agent ne voit pas ces bulletins');
select tests.ok((select count(*) from public.pay_rule_versions) = 0, '… ni les règles de paie');
select tests.logout();
