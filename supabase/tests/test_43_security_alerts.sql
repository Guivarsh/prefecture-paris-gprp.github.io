-- Alerte de sécurité déclenchée à la main : portée Sécurité / toute la Préfecture, bandeau, levée
create temp table u as select
  tests.create_user('Garde alerte', '100000000000000430') as garde,
  tests.create_user('Agent admin', '100000000000000431') as agent,
  tests.create_user('Candidat', '100000000000000432') as pending;
grant select on u to authenticated;
select tests.approve((select garde from u), array['security.visitors']);
select tests.approve((select agent from u), array['calendar.read']);
create temp table k(a1 uuid, a2 uuid); grant all on k to authenticated;

select tests.login((select agent from u));
select tests.throws($$select public.security_alert_raise('intrusion', 'securite', 'x', null, '[]', array['Rester calme'], null)$$, 'hors Sécurité : déclenchement refusé', '42501');
select tests.logout();

select tests.login((select garde from u));
select tests.throws($$select public.security_alert_raise('intrusion', 'securite', '  ', null, '[]', array['Rester calme'], null)$$, 'situation obligatoire', '22023');
select tests.throws($$select public.security_alert_raise('intrusion', 'securite', 'Intrus', null, '[{"description":""}]', array['Rester calme'], null)$$, 'chaque individu doit être décrit', '22023');
select tests.throws($$select public.security_alert_raise('intrusion', 'securite', 'Intrus', null, '[]', array[' '], null)$$, 'au moins une mesure', '22023');
insert into k(a1) select public.security_alert_raise('individu_dangereux', 'securite', 'Deux individus menaçants dans le hall', 'Hall d''accueil',
  '[{"description":"Homme, 30 ans, veste noire","signes":"cicatrice joue gauche","arme":true},{"description":"Femme, capuche grise"}]',
  array['Ne pas intervenir seul', 'Fermer les accès', ' '], null);
select tests.ok((select ref like 'AL-%-001' and jsonb_array_length(individuals) = 2 and (individuals -> 0 ->> 'arme')::boolean and cardinality(measures) = 2
  and raised_by_name is not null from public.security_alerts where id = (select a1 from k)), 'alerte enregistrée : individus, mesures nettoyées, référence');
select tests.ok((select count(*) from public.security_active_alerts()) = 1, 'la Sécurité voit le gyrophare');
select tests.logout();

select tests.login((select agent from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 0 and (select count(*) from public.security_alerts) = 0,
  'alerte « Sécurité » : invisible du reste de la Préfecture');
select tests.logout();

select tests.login((select garde from u));
select tests.throws($$select public.security_alert_raise('incendie', 'prefecture', 'Fumée', null, '[]', array['Évacuer'], array[' '])$$, 'toute la Préfecture : consignes du personnel obligatoires', '22023');
update k set a2 = public.security_alert_raise('incendie', 'prefecture', 'Fumée au 2e étage', '2e étage', '[]', array['Guider l''évacuation par l''escalier B'],
  array['Évacuez par l''escalier le plus proche', 'N''utilisez pas l''ascenseur']);
select tests.ok((select cardinality(staff_measures) = 2 and cardinality(measures) = 1 from public.security_alerts where id = (select a2 from k)), 'consignes Sécurité et personnel enregistrées séparément');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and entity_id = (select a2 from k)::text and priority = 'urgent') = 1,
  'alerte « toute la Préfecture » : chaque agent est notifié');
select tests.ok((select body like 'Consigne : Évacuez%(+1 autres sur le site)' from public.notifications where user_id = (select agent from u) and entity_id = (select a2 from k)::text),
  'le personnel reçoit sa propre consigne, pas celle de la Sécurité');
select tests.ok((select body like 'Fumée%' from public.notifications where user_id = (select garde from u) and entity_id = (select a2 from k)::text), 'la Sécurité reçoit la situation');
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and entity_id = (select a1 from k)::text) = 0,
  'alerte « Sécurité » : pas de notification hors Sécurité');
select tests.login((select agent from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 1, 'alerte « toute la Préfecture » : gyrophare pour tous les agents');
select tests.throws($$select public.security_alert_lift((select a2 from k), null)$$, 'seule la Sécurité lève l''alerte', '42501');
select tests.logout();
select tests.login((select pending from u));
select tests.ok((select count(*) from public.security_active_alerts()) = 0, 'compte non approuvé : rien');
select tests.logout();

select tests.login((select garde from u));
select public.security_alert_lift((select a2 from k), 'Fausse alerte, détecteur défectueux');
select tests.throws($$select public.security_alert_lift((select a2 from k), null)$$, 'déjà levée', '22023');
select tests.ok((select count(*) from public.security_active_alerts()) = 1, 'alerte levée : le gyrophare s''éteint');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select agent from u) and title like '%Fin d''alerte%') = 1, 'fin d''alerte notifiée');
