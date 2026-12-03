-- Enveloppes budgétaires séparées des comptes bancaires
create temp table u as select tests.create_user('Finances', '100000000000000001') as fin, tests.create_user('Policier', '600000000000000001') as cop;
grant select on u to authenticated;
insert into public.settings_versions(key, version, value) values ('budget.double_validation', 99, '{"actif": false, "seuil": 0}');
select tests.approve((select fin from u), array['budget.read', 'budget.manage', 'budget.decide']);
create temp table k(pref uuid, pn uuid, mo uuid, sa uuid, r1 uuid, r2 uuid, r3 uuid); grant all on k to authenticated, service_role;

select tests.login((select fin from u));
insert into k(pref) select id from public.budget_accounts where kind = 'prefecture';
update k set pn = public.budget_account_save(null, 'Police nationale', null, true, 1);
update k set mo = (select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'moyens'),
  sa = (select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'salaires');
select public.budget_adjust((select pref from k), null, 1000000, 'Dotation');
select tests.ok(public.budget_envelope_adjust((select mo from k), 200000, null) is not null, 'allocation de l''enveloppe Moyens');
select public.budget_envelope_adjust((select sa from k), 50000, 'Salaires de décembre');
select tests.ok((public.budget_account_summary((select pn from k)) ->> 'total')::bigint = 0, 'allouer une enveloppe ne touche pas au compte bancaire');
select tests.throws($$select public.budget_envelope_adjust((select mo from k), -300000, 'Trop')$$, 'une enveloppe ne descend pas sous 0', '22023');
select public.budget_envelope_adjust((select mo from k), -20000, null);
select tests.ok((select (e ->> 'balance')::bigint = 180000 and (e ->> 'allocated')::bigint = 180000
  from jsonb_array_elements(public.budget_envelopes_overview()) a, jsonb_array_elements(a -> 'envelopes') e where e ->> 'id' = (select mo from k)::text),
  'vue des enveloppes : solde et montant alloué');
select tests.throws($$select public.budget_transfer((select pn from k), null, (select pn from k), (select mo from k), 1000, 'Répartition')$$,
  'plus de répartition dans le compte bancaire', '22023');
select tests.throws($$select public.budget_envelope_save((select mo from k), (select pn from k), 'Moyens', 'moyens', false)$$,
  'enveloppe non vide : désactivation refusée', '22023');
select tests.logout();

-- Le service voit ses enveloppes mais ne peut pas les alimenter
select tests.login((select fin from u));
select public.budget_member_add((select pn from k), '600000000000000001', 'Ilan TYREL', 'responsable');
select tests.logout();
select tests.login((select cop from u));
select tests.ok((select count(*) from public.budget_envelope_movements) = 3, 'le service lit l''historique de ses enveloppes');
select tests.throws($$select public.budget_envelope_adjust((select mo from k), 1000, 'Je me sers')$$, 'le service ne peut pas allouer', '42501');
select tests.throws($$select public.budget_envelopes_overview()$$, 'ni voir les enveloppes des autres', '42501');
update k set r1 = public.budget_request_create((select pn from k), 'vehicule', 'normale', null, '[{"designation":"Véhicule","quantite":1,"prixUnitaire":100000}]'),
  r2 = public.budget_request_create((select pn from k), 'salaires', 'normale', null, '[{"designation":"Primes","quantite":1,"prixUnitaire":40000}]'),
  r3 = public.budget_request_create((select pn from k), 'equipement', 'normale', null, '[{"designation":"Gilets","quantite":10,"prixUnitaire":50000}]');
select tests.ok((public.budget_account_summary((select pn from k)) -> 'envelopes' -> 1 ->> 'pending')::bigint = 600000, 'demandes en attente par enveloppe');
select tests.logout();

-- Décisions
select tests.login((select fin from u));
select tests.ok(public.budget_request_decide((select r1 from k), '[{"quantite":1}]', null, null, false, false) = 'accordee', 'accord sans virement');
select tests.ok(private.envelope_balance((select mo from k)) = 80000 and (public.budget_account_summary((select pn from k)) ->> 'total')::bigint = 0
  and (public.budget_account_summary((select pref from k)) ->> 'total')::bigint = 1000000, 'enveloppe seule : Moyens prélevée, aucun mouvement bancaire');
select tests.ok((select paid_from_prefecture = false and envelope_id = (select mo from k) from public.budget_requests where id = (select r1 from k)), 'décision enregistrée sans virement');
select public.budget_request_decide((select r2 from k), '[{"quantite":1}]');
select tests.ok(private.envelope_balance((select sa from k)) = 10000 and private.envelope_balance((select mo from k)) = 80000,
  'demande de salaires prélevée sur l''enveloppe Salaires');
select tests.ok((public.budget_account_summary((select pn from k)) ->> 'total')::bigint = 0
  and (public.budget_account_summary((select pref from k)) ->> 'total')::bigint = 960000, 'versement depuis la Préfecture, le service n''a pas de compte bancaire');
select tests.throws($$select public.budget_request_decide((select r3 from k), '[{"quantite":10}]')$$, 'enveloppe insuffisante : refus', '22023');
select tests.ok(public.budget_request_decide((select r3 from k), '[{"quantite":10}]', null, null, true, true) = 'accordee', 'dépassement accepté explicitement');
select tests.ok(private.envelope_balance((select mo from k)) = -420000, 'enveloppe Moyens en dépassement');
select tests.logout();
