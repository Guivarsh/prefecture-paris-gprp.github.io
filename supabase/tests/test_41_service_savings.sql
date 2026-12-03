-- Économies des services : ajout (nouveau budget ou enveloppe), plafond mensuel, utilisation
create temp table u as select tests.create_user('Finances', '100000000000000001') as fin, tests.create_user('Policier', '600000000000000001') as cop;
grant select on u to authenticated;
select tests.approve((select fin from u), array['budget.read', 'budget.manage', 'budget.decide']);
select tests.approve((select cop from u), array[]::text[]);
create temp table k(pref uuid, pn uuid, mo uuid, ec uuid); grant all on k to authenticated, service_role;

select tests.login((select fin from u));
insert into k(pref) select id from public.budget_accounts where kind = 'prefecture';
update k set pn = public.budget_account_save(null, 'Police nationale', null, true, 1);
update k set mo = (select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'moyens'),
  ec = (select id from public.budget_envelopes where account_id = (select pn from k) and kind = 'economies');
select tests.ok((select ec from k) is not null, 'un service reçoit une enveloppe Économies');
select tests.ok(not exists (select 1 from public.budget_envelopes where account_id = (select pref from k) and kind = 'economies'), 'pas d''économies pour la Préfecture');
select public.budget_envelope_adjust((select mo from k), 300000, null);
select tests.throws($$select public.budget_envelope_adjust((select ec from k), 1000, null)$$, 'allocation directe des économies refusée', '22023');
select public.budget_savings_cap_set((select pn from k), 150000);
select public.budget_savings_add((select pn from k), 100000, null, 'Bonus');
select public.budget_savings_add((select pn from k), 50000, (select mo from k), null);
select tests.ok(private.envelope_balance((select ec from k)) = 150000 and private.envelope_balance((select mo from k)) = 250000,
  'économies : nouveau budget et budget non dépensé de l''enveloppe Moyens');
select tests.throws($$select public.budget_savings_add((select pn from k), 1, null, null)$$, 'plafond mensuel respecté', '22023');
select tests.ok((select (e ->> 'savedThisMonth')::bigint = 150000 and (e ->> 'monthlyCap')::bigint = 150000
  from jsonb_array_elements(public.budget_account_summary((select pn from k)) -> 'envelopes') e where e ->> 'kind' = 'economies'), 'économisé ce mois-ci et plafond exposés');
select tests.throws($$select public.budget_savings_use((select pn from k), 200000, (select mo from k), null)$$, 'pas plus que les économies disponibles', '22023');
select public.budget_savings_use((select pn from k), 40000, (select mo from k), 'Achat radios');
select tests.ok(private.envelope_balance((select ec from k)) = 110000 and private.envelope_balance((select mo from k)) = 290000, 'utilisation : économies reversées sur Moyens');
select public.budget_savings_cap_set((select pn from k), null);
select tests.ok(public.budget_savings_add((select pn from k), 500000, null, null) is not null, 'sans plafond : ajout libre');
select tests.logout();
select tests.login((select cop from u));
select tests.throws($$select public.budget_savings_add((select pn from k), 1, null, null)$$, 'réservé aux finances', '42501');
select tests.logout();
