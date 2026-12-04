-- Seconde validation au choix : droit budget.decide_alone
create temp table u as select tests.create_user('Chef finances', '100000000000000301') as chef, tests.create_user('Agent finances', '100000000000000302') as agent,
  tests.create_user('Policier', '600000000000000301') as cop;
grant select on u to authenticated;
insert into public.settings_versions(key, version, value) values ('budget.double_validation', 98, '{"actif": true, "seuil": 50000}');
select tests.approve((select chef from u), array['budget.read', 'budget.manage', 'budget.decide', 'budget.decide_alone']);
select tests.approve((select agent from u), array['budget.read', 'budget.decide']);
create temp table k(pn uuid, r1 uuid, r2 uuid); grant all on k to authenticated;

select tests.login((select chef from u));
insert into k(pn) select public.budget_account_save(null, 'Police nationale', null, true, 1);
select public.budget_envelope_adjust((select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'moyens'), 1000000, 'Enveloppe');
select public.budget_member_add((select pn from k), '600000000000000301', 'Ilan TYREL', 'responsable');
select tests.logout();
select tests.login((select cop from u));
update k set r1 = public.budget_request_create((select pn from k), 'equipement', 'normale', null, '[{"designation":"Radios","quantite":20,"prixUnitaire":5000}]'),
  r2 = public.budget_request_create((select pn from k), 'equipement', 'normale', null, '[{"designation":"Gilets","quantite":20,"prixUnitaire":5000}]');
select tests.logout();

select tests.login((select agent from u));
select tests.ok(public.budget_request_decide((select r1 from k), '[{"quantite":20}]', null, null, false, false) = 'a_valider', 'sans le droit : seconde validation au-delà du seuil');
select tests.throws($$select public.budget_request_validate((select r1 from k), true, null)$$, 'l''auteur ne peut pas valider sa propre décision', '42501');
select tests.logout();

select tests.login((select chef from u));
select tests.ok(public.budget_request_decide((select r2 from k), '[{"quantite":20}]', null, null, false, false) = 'accordee', 'avec le droit : décision appliquée immédiatement');
select tests.ok(public.budget_request_validate((select r1 from k), true, null) = 'accordee', 'avec le droit : il confirme une décision en attente');
select tests.ok((select count(*) from public.budget_requests where account_id = (select pn from k) and status = 'accordee') = 2, 'les deux demandes sont accordées');
select tests.logout();
