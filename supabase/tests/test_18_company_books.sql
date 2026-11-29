-- Charges, solde du compte, déclarants
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Patron', '500000000000000031') as boss,
  tests.create_user('Comptable', '500000000000000032') as accountant, tests.create_user('Intrus', '500000000000000033') as other;
grant select on u to authenticated;
select tests.approve((select admin from u), array['companies.manage']);
create temp table k(c uuid, ch uuid, acc uuid, decl uuid, period text); grant all on k to authenticated;

select tests.login((select admin from u));
insert into k(c, period) select public.company_create('Garage Ouest', 'Garage', '500000000000000031', 'Jean OUEST', 'aucune', null, 't'),
  private.period_add(private.period_of(now()), -1);
select tests.logout();

-- Charges saisies par le dirigeant
select tests.login((select boss from u));
update k set ch = public.company_charge_add((select c from k), private.period_monday((select period from k)), 'loyer', 'Loyer du local', 30000);
select public.company_charge_add((select c from k), private.period_monday((select period from k)) + 2, 'carburant', 'Plein dépanneuse', 5000);
select public.company_charge_add((select c from k), private.period_monday((select period from k)) + 3, 'achats', 'Pièces', 15000);
select tests.throws($$select public.company_charge_add((select c from k), current_date + 3, 'achats', 'Futur', 100)$$, 'date future refusée', '22023');
select tests.throws($$select public.company_charge_add((select c from k), current_date, 'achats', 'Zéro', 0)$$, 'montant nul refusé', '22023');
select public.company_charge_cancel((select ch from k), 'Doublon');
select tests.ok(public.company_charges_total((select c from k), (select period from k)) = 20000, 'total des charges de la semaine (annulée exclue)');
select tests.throws($$delete from public.company_charges$$, 'une charge n''est jamais supprimée', '42501');
-- Bénéfice net imposé : CA − charges − salaires
select tests.ok((select (p ->> 'resultat')::bigint = 500000 - 20000 - 60000
  from (select public.declaration_preview((select c from k), (select period from k), 500000, 20000, '[{"nom":"A","salaire":60000}]') p) x),
  'le bénéfice net (CA − charges − salaires) est la base imposée');
update k set decl = public.declaration_submit((select c from k), (select period from k), 500000, 20000, '[{"nom":"A","salaire":60000}]', 'Jean OUEST',
  null, false, null, 845000);
select tests.ok((select account_balance = 845000 from public.tax_declarations where id = (select decl from k)), 'solde du compte enregistré avec la déclaration');
select public.company_balance_record((select c from k), -1200, 'Découvert');
select tests.ok((select count(*) from public.company_balances where company_id = (select c from k)) = 2, 'historique du solde');
-- Déclarant ajouté par le dirigeant
update k set acc = public.company_add_declarant((select c from k), '500000000000000032', 'Paul COMPTA');
select tests.throws($$select public.company_add_declarant((select c from k), '500000000000000032', 'Paul COMPTA')$$, 'pas de doublon d''accès', '23505');
select tests.ok((select count(*) from public.company_access where company_id = (select c from k)) = 2, 'le dirigeant voit les accès de son entreprise');
select tests.logout();

select tests.login((select accountant from u));
select tests.ok((select count(*) from public.my_companies() where role = 'declarant') = 1, 'le déclarant accède à l''entreprise');
select public.company_charge_add((select c from k), current_date, 'fournitures', 'Papier', 900);
select tests.throws($$select public.company_add_declarant((select c from k), '500000000000000033', 'Intrus')$$, 'un déclarant ne peut pas ajouter d''autres personnes', '42501');
select tests.logout();

select tests.login((select other from u));
select tests.ok((select count(*) from public.company_charges) = 0, 'une personne extérieure ne voit pas les charges');
select tests.throws($$select public.company_charge_add((select c from k), current_date, 'achats', 'X', 10)$$, 'ni ne peut en saisir', '42501');
select tests.logout();

select tests.login((select boss from u));
select public.company_remove_declarant((select acc from k), 'Départ');
select tests.logout();
select tests.login((select accountant from u));
select tests.ok((select count(*) from public.my_companies()) = 0, 'déclarant retiré : plus d''accès');
select tests.logout();
select tests.login((select admin from u));
select public.company_add_declarant((select c from k), '500000000000000033', 'Marie AIDE');
select tests.ok((select count(*) from public.company_access where role = 'declarant' and revoked_at is null) = 1, 'les Finances publiques ajoutent aussi des déclarants');
select tests.logout();

-- Chiffre d'affaires négatif : déficit, pas d'impôt sur le bénéfice, cotisations dues
select tests.login((select boss from u));
select tests.ok((select (p ->> 'resultat')::bigint = -50000 - 20000 - 60000 and (p ->> 'impot')::bigint = 0 and (p ->> 'cotisations')::bigint > 0
  from (select public.declaration_preview((select c from k), private.period_add((select period from k), -1), -50000, 20000, '[{"nom":"A","salaire":60000}]') p) x),
  'CA négatif accepté : déficit, impôt nul, cotisations dues');
select public.declaration_submit((select c from k), private.period_add((select period from k), -1), -50000, 20000, '[{"nom":"A","salaire":60000}]', 'Jean OUEST');
select tests.throws($$select public.declaration_preview((select c from k), (select period from k), 100, -5, '[]')$$, 'charges négatives refusées', '22023');
select tests.logout();
