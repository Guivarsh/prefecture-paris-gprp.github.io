-- Alertes d'incohérence sur les déclarations
create temp table u as select tests.create_user('Admin', '100000000000000001') as admin, tests.create_user('Patron', '500000000000000041') as boss,
  tests.create_user('Agent', '100000000000000042') as agent;
grant select on u to authenticated;
select tests.approve((select admin from u), array['companies.manage', 'finance.rules', 'finance.declarations', 'finance.read']);
select tests.approve((select agent from u), array['rh.read']);
create temp table k(c uuid, p text, d uuid, e1 uuid, e2 uuid); grant all on k to authenticated;

select tests.login((select admin from u));
insert into k(c, p) select public.company_create('Bar Exemple', 'Bar', '500000000000000041', 'Jean BAR', 'aucune', null, 't'), private.period_of(now());
select tests.logout();

select tests.login((select boss from u));
update k set e1 = public.company_employee_upsert((select c from k), null, 'Paul UN', null, 'Serveur', null),
             e2 = public.company_employee_upsert((select c from k), null, 'Léa DEUX', null, 'Serveuse', null);
select public.company_employee_set_salary((select e1 from k), 30000);
select public.company_employee_set_salary((select e2 from k), 30000);
-- Historique régulier : 4 semaines autour de 500 000 €, solde 100 000 €
select public.declaration_submit((select c from k), private.period_add((select p from k), -w), 480000 + w * 10000, 50000,
  '[{"nom":"Paul UN","salaire":30000},{"nom":"Léa DEUX","salaire":30000}]', 'Jean BAR', null, false, null, case when w = 3 then 100000 end)
from generate_series(6, 3, -1) w;
select tests.ok((select count(*) from public.tax_declarations where company_id = (select c from k)) = 4, 'historique déposé');
select tests.ok((select count(*) from public.declaration_alerts) = 0, 'une entreprise ne voit pas les alertes (aucune ici de toute façon)');

-- Semaine suspecte : CA effondré, un salarié oublié, salaires sous-déclarés, charges ≠ registre, solde qui explose
select public.company_charge_add((select c from k), private.period_monday(private.period_add((select p from k), -2)), 'loyer', 'Loyer', 20000);
update k set d = public.declaration_submit((select c from k), private.period_add((select p from k), -2), 50000, 80000,
  '[{"nom":"Paul UN","salaire":10000}]', 'Jean BAR', null, false, null, 900000);
select tests.ok((select count(*) from public.declaration_alerts) = 0, 'le dirigeant ne voit pas les alertes');
select tests.logout();

select tests.login((select admin from u));
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'baisse_ca') = 3, 'baisse de 90 % du CA : grave');
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'salaries_manquants') = 2, 'un salarié non déclaré : attention');
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'masse_inferieure_registre') = 3, 'salaires sous-déclarés de 83 % : grave');
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'charges_ecart_registre') = 3, 'charges 80 000 € contre 20 000 € au registre : grave');
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'charges_sup_ca') = 2, 'charges à 160 % du CA : attention');
select tests.ok((select level from public.declaration_alerts where declaration_id = (select d from k) and code = 'solde_incoherent') = 3, 'solde +800 000 € pour 50 000 € de CA : grave');
select tests.ok((select count(*) from public.declaration_alerts where declaration_id <> (select d from k) and code <> 'retards_repetes') = 0, 'aucune incohérence sur les semaines normales');
select tests.ok((select max(level) from public.declaration_alerts where code = 'retards_repetes') = 3, '5 déclarations en retard en 8 semaines : grave');
select tests.ok((select count(*) from public.notifications where user_id = (select admin from u) and priority = 'high' and title like 'Alerte grave%') = 1, 'agent des déclarations notifié (grave)');
select tests.ok((select count(*) from public.discord_outbox where event_type = 'declaration_alerte') = 0, 'Discord : événement désactivé par défaut');

-- Classement d'une alerte
select tests.throws($$select public.declaration_alert_resolve((select id from public.declaration_alerts where code = 'baisse_ca'), '')$$, 'note obligatoire', '22023');
select public.declaration_alert_resolve((select id from public.declaration_alerts where code = 'baisse_ca'), 'Fermeture pour travaux confirmée');
select tests.ok((select resolved_by_name is not null from public.declaration_alerts where code = 'baisse_ca'), 'alerte classée avec son auteur');

-- Réglages : on désactive la règle des charges et on durcit la baisse ; le recalcul garde l'alerte classée
select tests.ok((public.declaration_alert_settings() -> 'regles' -> 'baisse_ca' ->> 'grave')::int = 80, 'réglages par défaut lisibles');
select public.declaration_alert_settings_save(jsonb_set(jsonb_set(public.declaration_alert_settings(), '{regles,charges_sup_ca,actif}', 'false'), '{regles,salaries_manquants,attention}', '5'));
select tests.ok(public.declaration_alerts_recheck(private.period_add((select p from k), -2)) = 1, 'recalcul de la semaine');
select tests.ok((select count(*) from public.declaration_alerts where code = 'charges_sup_ca') = 0, 'règle désactivée : alerte retirée');
select tests.ok((select count(*) from public.declaration_alerts where code = 'salaries_manquants') = 0, 'seuil relevé : alerte retirée');
select tests.ok((select count(*) from public.declaration_alerts where code = 'baisse_ca' and resolved_at is not null) = 1, 'l''alerte classée est conservée');
select tests.throws($$select public.declaration_alert_settings_save('{"semaines":0,"caMin":1,"notifier":3,"regles":{}}')$$, 'historique invalide refusé', '22023');
select tests.throws($$select public.declaration_alert_settings_save('{"semaines":4,"caMin":1,"notifier":3,"regles":{"inconnue":{"actif":true}}}')$$, 'règle inconnue refusée', '22023');

-- Rectificative qui fait fondre le CA
select public.declaration_submit((select c from k), private.period_add((select p from k), -3), 100000, 50000,
  '[{"nom":"Paul UN","salaire":30000},{"nom":"Léa DEUX","salaire":30000}]', 'Jean BAR', null, false,
  (select id from public.tax_declarations where company_id = (select c from k) and period = private.period_add((select p from k), -3) and status = 'submitted'), null);
select tests.ok((select level from public.declaration_alerts a join public.tax_declarations t on t.id = a.declaration_id
  where a.code = 'rectif_baisse' and t.rectificative) = 3, 'rectificative −80 % : grave');
select tests.logout();

-- Sans permission financière : rien
select tests.login((select agent from u));
select tests.ok((select count(*) from public.declaration_alerts) = 0, 'un agent sans permission ne voit pas les alertes');
select tests.throws($$select public.declaration_alert_settings()$$, 'ni les réglages', '42501');
select tests.throws($$select public.declaration_alert_resolve((select gen_random_uuid()), 'x')$$, 'ni ne classe', '42501');
select tests.logout();
