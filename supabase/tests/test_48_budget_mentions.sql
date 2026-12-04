-- Mentions Discord : nouvelle demande → rôle du service + rôle des Finances publiques
create temp table u as select tests.create_user('Finances', '100000000000000201') as fin, tests.create_user('Policier', '600000000000000201') as cop,
  tests.create_user('Agent', '100000000000000202') as simple;
grant select on u to authenticated;
select tests.approve((select fin from u), array['budget.read', 'budget.manage', 'budget.decide']);
select tests.approve((select simple from u), array['budget.read']);
create temp table k(pn uuid, req uuid); grant all on k to authenticated, service_role;
update public.notification_events set enabled = true where code like 'budget_%';
update public.notification_events set mention_mode = 'destinataire' where code = 'budget_demande';

select tests.login((select simple from u));
select tests.throws($$select public.budget_finance_role_save('1300000000000000001')$$, 'réglage réservé à budget.manage ou discord.manage', '42501');
select tests.logout();

select tests.login((select fin from u));
select tests.ok(public.budget_settings() -> 'financeRole' = 'null'::jsonb, 'aucun rôle des finances par défaut');
select tests.throws($$select public.budget_finance_role_save('@Finances')$$, 'identifiant numérique exigé', '22023');
select public.budget_finance_role_save('1300000000000000001');
select tests.ok(public.budget_settings() ->> 'financeRole' = '1300000000000000001', 'rôle des finances enregistré');
insert into k(pn) select public.budget_account_save(null, 'Police nationale', '1205629589515276359', true, 1);
select public.budget_member_add((select pn from k), '600000000000000201', 'Ilan TYREL', 'responsable');
select tests.logout();

select tests.login((select cop from u));
update k set req = public.budget_request_create((select pn from k), 'equipement', 'prioritaire', null, '[{"designation":"Radios","quantite":2,"prixUnitaire":3000}]');
select tests.logout();

set role service_role;
select public.budget_document_result(id, (select pn from k) || '/' || ref || '.png', null) from public.budget_documents where request_id = (select req from k) and kind = 'demande';
reset role;
select tests.ok((select payload ->> 'service' = 'Police nationale' from public.discord_outbox where event_type = 'budget_demande'), 'le message nomme le service (et non « Préfecture »)');
select tests.ok((select mention_role_id = '1205629589515276359' and payload -> 'extra_roles' = '["1300000000000000001"]'::jsonb
  from public.discord_outbox where event_type = 'budget_demande'), 'mention du rôle du service et du rôle des finances');
select tests.ok((select budget_account_id is null from public.discord_outbox where event_type = 'budget_demande'), 'publiée dans le salon des finances, pas celui du service');

select tests.login((select fin from u));
select public.budget_request_ask((select req from k), 'Quel modèle de radio ?');
select tests.logout();
select tests.login((select cop from u));
select public.budget_request_reply((select req from k), 'Motorola', null);
select tests.logout();
select tests.ok((select mention_role_id is null and payload -> 'extra_roles' = '["1300000000000000001"]'::jsonb from public.discord_outbox where event_type = 'budget_reponse'),
  'réponse du service : seules les finances sont mentionnées');
select tests.ok((select payload -> 'extra_roles' is null from public.discord_outbox where event_type = 'budget_precisions'), 'précisions au service : pas de mention des finances');

select tests.login((select fin from u));
select public.budget_finance_role_save('');
select tests.ok(public.budget_settings() -> 'financeRole' = 'null'::jsonb, 'rôle retiré');
select tests.logout();
