-- Double validation des demandes de moyens
create temp table u as select tests.create_user('Finances 1', '100000000000000001') as f1, tests.create_user('Finances 2', '100000000000000002') as f2,
  tests.create_user('Policier', '600000000000000001') as cop;
grant select on u to authenticated;
select tests.approve((select f1 from u), array['budget.read', 'budget.manage', 'budget.decide']);
select tests.approve((select f2 from u), array['budget.read', 'budget.decide']);
create temp table k(pref uuid, pn uuid, mo uuid, r1 uuid, r2 uuid); grant all on k to authenticated, service_role;

select tests.login((select f1 from u));
select tests.ok((public.budget_settings() -> 'doubleValidation' ->> 'seuil')::bigint = 50000, 'réglage par défaut : au-delà de 50 000 €');
insert into k(pref) select id from public.budget_accounts where kind = 'prefecture';
update k set pn = public.budget_account_save(null, 'Police nationale', null, true, 1);
update k set mo = (select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'moyens');
select public.budget_adjust((select pref from k), null, 1000000, 'Dotation');
select public.budget_envelope_adjust((select mo from k), 500000, null);
select public.budget_member_add((select pn from k), '600000000000000001', 'Ilan TYREL', 'responsable');
select tests.logout();

select tests.login((select cop from u));
update k set r1 = public.budget_request_create((select pn from k), 'vehicule', 'normale', null, '[{"designation":"Véhicule","quantite":2,"prixUnitaire":60000}]'),
  r2 = public.budget_request_create((select pn from k), 'equipement', 'normale', null, '[{"designation":"Radios","quantite":10,"prixUnitaire":3000}]');
select tests.logout();

select tests.login((select f1 from u));
select tests.ok(public.budget_request_decide((select r2 from k), '[{"quantite":10}]') = 'accordee', 'sous le seuil : décision immédiate');
select tests.ok(public.budget_request_decide((select r1 from k), '[{"quantite":2}]') = 'a_valider', 'au-delà du seuil : en attente de seconde validation');
select tests.ok(private.envelope_balance((select mo from k)) = 470000 and (public.budget_account_summary((select pref from k)) ->> 'total')::bigint = 970000,
  'rien n''est prélevé ni versé avant la seconde validation');
select tests.throws($$select public.budget_request_validate((select r1 from k), true)$$, 'l''auteur ne peut pas valider sa propre décision', '42501');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select f2 from u) and title like 'Seconde validation requise%') = 1, 'les autres décideurs sont notifiés');

select tests.login((select f2 from u));
select tests.throws($$select public.budget_request_validate((select r1 from k), false)$$, 'rejet : motif obligatoire', '22023');
select tests.ok(public.budget_request_validate((select r1 from k), false, 'Un seul véhicule') = 'recue', 'rejet : la demande revient à traiter');
select tests.ok((select status = 'recue' and amount_granted is null from public.budget_requests where id = (select r1 from k)), 'décision effacée');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select f1 from u) and title like 'Décision rejetée%') = 1, 'l''auteur est prévenu du rejet');

select tests.login((select f1 from u));
select public.budget_request_decide((select r1 from k), '[{"quantite":2}]', null, null, false, false);
select tests.logout();
select tests.login((select f2 from u));
select tests.ok(public.budget_request_validate((select r1 from k), true) = 'accordee', 'seconde validation : accordée');
select tests.ok((select decided_by = (select f2 from u) and first_decision_by = (select f1 from u) and paid_from_prefecture = false from public.budget_requests where id = (select r1 from k)),
  'les deux personnes et le choix « sans virement » sont conservés');
select tests.ok(private.envelope_balance((select mo from k)) = 350000, 'enveloppe prélevée après validation');
select tests.throws($$select public.budget_double_validation_save(true, 100000, 'x')$$, 'réglage réservé à budget.manage', '42501');
select tests.logout();

select tests.login((select f1 from u));
select public.budget_double_validation_save(false, 50000, 'Test');
select tests.ok((public.budget_settings() -> 'doubleValidation' ->> 'actif')::boolean = false, 'double validation désactivable');
select tests.logout();
