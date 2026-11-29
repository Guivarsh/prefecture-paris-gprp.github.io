-- Semaines dispensées : ni relance, ni « manquante », ni majoration
delete from public.tax_rule_versions;
insert into public.tax_rule_versions(version, params, reason, source) values (1,
  '{"baremeIS":[{"taux":0,"jusqua":null,"libelle":""}],"baremeCot":[{"taux":0,"jusqua":null,"libelle":""}],"baremeCotBase":"individuel",
    "majoration":10,"delaiJours":2,"exoActive":false,"exoIS":85,"exoCot":35,"exoPeriodes":3,"exoDegressif":true,"debutSuivi":"2026-S42",
    "rappelEcheance":{"actif":true,"heure":18}}', 'test', 'import');
create temp table u as select tests.create_user('Fisc', '100000000000000001') as fisc, tests.create_user('Patron', '500000000000000051') as boss;
grant select on u to authenticated;
select tests.approve((select fisc from u), array['finance.declarations', 'companies.manage']);
create temp table k(c uuid, w uuid); grant all on k to authenticated;
select tests.login((select fisc from u));
insert into k(c) select public.company_create('Mirror', null, '500000000000000051', 'Patron', 'aucune', '2026-S40', 't');
update k set w = public.company_waive_period((select c from k), '2026-S47', 'Déclaration faite ailleurs');
select tests.throws($$select public.company_waive_period((select c from k), '2026-S47', 'x2')$$, 'pas de double dispense', '23505');
select tests.throws($$select public.company_waive_period((select c from k), '2026-S47', '')$$, 'motif obligatoire', '22023');
select tests.logout();
delete from public.discord_outbox; delete from public.notifications where category = 'fiscalite' and title like '%manquante%';
set role service_role;
select tests.ok((public.fiscal_tick('2026-11-23 07:00:00+00') ->> 'opened')::int = 0, 'semaine dispensée : pas d''ouverture/relance');
select tests.ok((public.fiscal_tick('2026-11-24 23:05:00+00') ->> 'missing')::int = 0, 'semaine dispensée : jamais « manquante »');
reset role;
select tests.ok((select count(*) from public.notifications where user_id = (select boss from u) and title like 'Semaine 2026-S47 dispensée%') = 1, 'le dirigeant est informé');
select tests.login((select boss from u));
select tests.ok((select count(*) from public.company_period_waivers) = 1, 'le dirigeant voit la dispense');
select tests.throws($$select public.company_waive_period((select c from k), '2026-S46', 'Moi-même')$$, 'le dirigeant ne peut pas se dispenser', '42501');
select tests.logout();
select tests.login((select fisc from u));
select public.company_waiver_revoke((select w from k), 'Erreur');
select tests.logout();
set role service_role;
select tests.ok((public.fiscal_tick('2026-11-24 23:10:00+00') ->> 'missing')::int = 1, 'dispense retirée : de nouveau « manquante »');
reset role;
