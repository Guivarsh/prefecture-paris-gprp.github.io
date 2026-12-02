-- Dispense de la majoration de retard
create function tests.decl(p uuid) returns public.tax_declarations language sql security definer set search_path = '' as $$ select * from public.tax_declarations where id = p $$;
create function tests.assess(p uuid) returns setof public.tax_assessments language sql security definer set search_path = '' as $$ select * from public.tax_assessments where declaration_id = p order by version $$;
create function tests.corders() returns setof public.convoy_orders language sql security definer set search_path = '' as $$ select * from public.convoy_orders $$;
grant execute on function tests.decl(uuid), tests.assess(uuid), tests.corders() to authenticated;
create temp table u as select tests.create_user('Admin', '100000000000000071') as admin, tests.create_user('Patron', '500000000000000071') as boss,
  tests.create_user('Convoyeur', '500000000000000072') as convoy;
grant select on u to authenticated;
select tests.approve((select admin from u), array['companies.manage', 'finance.declarations', 'finance.read', 'finance.payments', 'convoy.manage']);
create temp table k(c uuid, v uuid, p text, d1 uuid, d2 uuid, d3 uuid, a2 uuid); grant all on k to authenticated;

select tests.login((select admin from u));
insert into k(c, v, p) select public.company_create('Garage Est', 'Garage', '500000000000000071', 'Jean EST', 'aucune', null, 't'),
  public.company_create('Fourgons Est', 'Convoyage de fonds', '500000000000000072', 'Marc EST', 'aucune', null, 't'), private.period_of(now());
select public.convoy_designate((select v from k), true, 'Contrat');
select tests.logout();

-- Trois déclarations déposées en retard
select tests.login((select boss from u));
update k set d1 = public.declaration_submit((select c from k), private.period_add((select p from k), -4), 500000, 50000, '[]', 'Jean EST', null, false, null, null);
update k set d2 = public.declaration_submit((select c from k), private.period_add((select p from k), -3), 500000, 50000, '[]', 'Jean EST', null, false, null, null);
update k set d3 = public.declaration_submit((select c from k), private.period_add((select p from k), -2), 500000, 50000, '[]', 'Jean EST', null, false, null, null);
select tests.ok((select late and majoration > 0 from tests.decl((select d1 from k))), 'déclaration en retard majorée');
select tests.throws($$select public.declaration_waive_late((select d1 from k), 'Bug du site')$$, 'l''entreprise ne peut pas se dispenser', '42501');
select tests.logout();

-- Déclaration en attente : le bulletin sera émis sans majoration
select tests.login((select admin from u));
select tests.throws($$select public.declaration_waive_late((select d1 from k), '')$$, 'motif obligatoire', '22023');
select public.declaration_waive_late((select d1 from k), 'Panne du site le jour de l''échéance');
select tests.ok((select majoration = 0 and maj_pct = 0 and late and late_waived_amount > 0 and total = impot + cotisations - credit
  and late_waived_reason = 'Panne du site le jour de l''échéance' from tests.decl((select d1 from k))), 'majoration retirée, retard conservé, dispense tracée');
select tests.throws($$select public.declaration_waive_late((select d1 from k), 'encore')$$, 'pas deux fois', '22023');
select tests.throws($$update public.tax_declarations set total = 1 where id = (select d1 from k)$$, 'la déclaration reste immuable hors dispense');
select public.declaration_review((select d1 from k), true);
select tests.ok((select amount = (select total from tests.decl((select d1 from k))) from tests.assess((select d1 from k))), 'bulletin émis sans majoration');

-- Bulletin émis, paiement partiel, collecte du convoyeur : nouvelle version du bulletin
select public.declaration_review((select d2 from k), true);
update k set a2 = (select id from tests.assess((select d2 from k)) limit 1);
select public.payment_record((select c from k), (select a2 from k), null, 10000, 'virement', null, 'k-waive-1');
select public.declaration_waive_late((select d2 from k), 'Retard dû à la Préfecture');
select tests.ok((select string_agg(status || ':' || version, ',' order by version) from tests.assess((select d2 from k))) = 'remplacee:1,a_payer:2', 'ancien bulletin remplacé, nouvelle version à payer');
select tests.ok((select amount from tests.assess((select d2 from k)) where status = 'a_payer') = (select total from tests.decl((select d2 from k))), 'nouveau bulletin au montant sans majoration');
select tests.ok((select count(*) from public.company_payments where assessment_id = (select id from tests.assess((select d2 from k)) where status = 'a_payer')) = 1, 'paiement déjà reçu reporté sur la nouvelle version');
select tests.ok((select o.amount = (select total from tests.decl((select d2 from k))) - 10000 and o.status = 'a_planifier'
  from tests.corders() o where o.assessment_id = (select id from tests.assess((select d2 from k)) where status = 'a_payer')), 'collecte ajustée au reste à payer');
select tests.ok((select count(*) from tests.corders() where status = 'annule') = 0, 'aucune collecte annulée ni recréée');
select tests.ok((select count(*) from tests.corders() where status = 'a_planifier') = 2, 'une collecte par bulletin');

-- Bulletin déjà payé : dispense refusée
select public.declaration_review((select d3 from k), true);
select public.payment_record((select c from k), a.id, null, a.amount, 'virement', null, 'k-waive-2') from tests.assess((select d3 from k)) a;
select tests.throws($$select public.declaration_waive_late((select d3 from k), 'Trop tard')$$, 'bulletin payé : refus', '22023');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select boss from u) and title like 'Majoration de retard dispensée%') = 2, 'entreprise notifiée');
select tests.ok((select count(*) from public.notifications where user_id = (select convoy from u) and title like 'Collecte % : nouveau montant%') = 1, 'convoyeur prévenu du nouveau montant');
