-- Gestion de crise ORSEC / NOVI : les six scénarios de validation.
create temp table u as select
  tests.create_user('Préfet', '100000000000000401') as prefet,
  tests.create_user('Observateur', '100000000000000402') as obs,
  tests.create_user('Chef police', '600000000000000401') as chefpn,
  tests.create_user('Représentant police', '600000000000000402') as reppn,
  tests.create_user('Agent police', '600000000000000403') as agentpn,
  tests.create_user('Chef SAMU', '700000000000000401') as chefsamu,
  tests.create_user('Chef DIRIF', '800000000000000401') as chefdirif;
grant select on u to authenticated;
select tests.approve((select prefet from u), array['crise.read', 'crise.manage', 'budget.manage']);
select tests.approve((select obs from u), array['crise.read']);
create temp table k(pn uuid, samu uuid, dirif uuid, d uuid, m1 uuid, m2 uuid, dem uuid, doc uuid); grant all on k to authenticated;

select tests.login((select prefet from u));
insert into k(pn, samu, dirif) select public.budget_account_save(null, 'Police nationale', null, true, 1), public.budget_account_save(null, 'SAMU', null, true, 2),
  public.budget_account_save(null, 'DIRIF', null, true, 3);
select public.budget_member_add((select pn from k), '600000000000000401', 'Chef PN', 'responsable');
select public.budget_member_add((select pn from k), '600000000000000402', 'Rep PN', 'membre');
select public.budget_member_add((select pn from k), '600000000000000403', 'Agent PN', 'membre');
select public.budget_member_add((select samu from k), '700000000000000401', 'Chef SAMU', 'responsable');
select public.budget_member_add((select dirif from k), '800000000000000401', 'Chef DIRIF', 'responsable');
select tests.logout();

-- Test 1 — Préparation
select tests.login((select chefsamu from u));
select tests.throws($$select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant"}')$$, 'un autre service ne modifie pas la fiche', '42501');
select tests.logout();
select tests.login((select agentpn from u));
select tests.throws($$select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant"}')$$, 'un simple membre peut modifier la fiche (contrôles de saisie appliqués)', '22023');
select tests.ok((public.crise_fiche((select pn from k)) ->> 'canEdit')::boolean, 'fiche modifiable par un simple membre');
select tests.logout();
select tests.login((select chefpn from u));
select tests.throws($$select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant","rep_last_name":"Martin"}')$$, 'champs obligatoires du représentant', '22023');
select tests.throws($$select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant","rep_last_name":"Martin","rep_first_name":"Paul","rep_phone":"555-0101",
  "rep_function":"Chef d''état-major","rep_service":"Police nationale","sup_last_name":"Durand"}')$$, 'suppléant incomplet refusé', '22023');
select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant","rep_last_name":"Martin","rep_first_name":"Paul","rep_phone":"555-0101",
  "rep_function":"Chef d''état-major","rep_service":"Police nationale","rep_discord":"600000000000000402",
  "sup_grade":"Capitaine","sup_last_name":"Durand","sup_first_name":"Léa","sup_phone":"555-0102","sup_function":"Adjointe",
  "consignes":"Rappel des agents par Discord, permanence au commissariat central.","staff_total":"40","staff_lead":"6","skills":"BAC, CRS",
  "materiel":[{"categorie":"vehicule","designation":"Véhicules sérigraphiés","quantite":12},{"categorie":"communication","designation":"Radios","quantite":30}],
  "observations":"Effectif réduit la nuit."}');
select tests.ok((select rep_last_name = 'Martin' and staff_total = 40 and jsonb_array_length(materiel) = 2 from public.crise_fiches where account_id = (select pn from k)),
  'fiche de préparation enregistrée');
select tests.logout();
select tests.login((select chefsamu from u));
select public.crise_fiche_save((select samu from k), '{"rep_grade":"Médecin chef","rep_last_name":"Leroy","rep_first_name":"Anne","rep_phone":"555-0201","rep_function":"Régulatrice","rep_service":"SAMU","staff_total":"15"}');
select tests.ok(tests.count('select 1 from public.crise_fiches') = 1, 'un service ne voit que sa propre fiche');
select tests.throws($$select public.crise_fiche((select pn from k))$$, 'fiche d''un autre service inaccessible', '42501');
select tests.logout();
select tests.login((select obs from u));
select tests.ok((select count(*) from public.crise_fiches_overview() where fiche is not null) = 2, 'la Préfecture consulte toutes les fiches');
select tests.throws($$select public.crise_dispositif_save(null, '{"name":"Test","type":"NOVI"}')$$, 'consultation seule : pas de création', '42501');
select tests.logout();

-- Test 2 — Création
select tests.login((select prefet from u));
select tests.throws($$select public.crise_dispositif_save(null, '{"name":"Test","type":"PLAN"}')$$, 'type ORSEC ou NOVI', '22023');
update k set d = public.crise_dispositif_save(null, '{"name":"Effondrement gare du Nord","type":"NOVI","level":"pre_alerte","authority":"Préfet de police",
  "reason":"Effondrement partiel","zone":"Paris 10e","consignes":"Point de regroupement : parvis de la gare."}');
select tests.ok((select status = 'preparation' and ref like 'NOVI-%' from public.crise_dispositifs where id = (select d from k)), 'dispositif NOVI en préparation');
select public.crise_services_set((select d from k), array[(select pn from k), (select samu from k)]);
select tests.ok((select fiche_snapshot is null from public.crise_services where account_id = (select pn from k)), 'instantané pris seulement à l''activation');
update k set m1 = public.crise_mission_save(null, (select d from k), (select pn from k), '{"title":"Boucler le périmètre","objective":"Aucune personne dans la zone","responsible":"Cdt Martin","due_at":"2020-01-01T10:00:00Z"}'),
  m2 = public.crise_mission_save(null, (select d from k), (select samu from k), '{"title":"Poste médical avancé","instructions":"Installer sur le parvis"}');
select tests.throws($$select public.crise_mission_save(null, (select d from k), (select dirif from k), '{"title":"Hors dispositif"}')$$, 'mission pour un service non engagé', '22023');
select public.crise_mission_save((select m1 from k), null, null, '{"title":"Boucler le périmètre nord","objective":"Aucune personne dans la zone","due_at":"2020-01-01T10:00:00Z"}');
select tests.ok((select title from public.crise_missions where id = (select m2 from k)) = 'Poste médical avancé', 'modifier une mission ne touche pas celles des autres services');
select public.crise_service_instructions((select d from k), (select samu from k), 'Renfort de deux équipes.');
select tests.logout();
select tests.login((select chefpn from u));
select tests.ok(tests.count('select 1 from public.crise_dispositifs') = 0, 'dispositif en préparation invisible pour les services');
select tests.ok(tests.count('select 1 from public.crise_my_dispositifs()') = 0, 'aucun onglet avant activation');
select tests.logout();

-- Test 3 — Activation
select tests.login((select prefet from u));
select public.crise_activate((select d from k));
select tests.throws($$select public.crise_activate((select d from k))$$, 'pas de double activation', '55000');
select tests.ok((select status = 'actif' and activated_at is not null and level = 'activation' from public.crise_dispositifs where id = (select d from k)), 'dispositif actif, heure enregistrée');
select tests.ok((select fiche_snapshot ->> 'rep_last_name' = 'Martin' from public.crise_services where account_id = (select pn from k) and dispositif_id = (select d from k)), 'représentant récupéré automatiquement');
select tests.ok(exists (select 1 from public.crise_journal where dispositif_id = (select d from k) and action = 'activation'), 'activation au journal');
select tests.logout();
select tests.ok((select count(*) from public.notifications n join public.profiles p on p.id = n.user_id where p.discord_id like '6000000000000004%' and n.category = 'crise' and n.priority = 'urgent') = 3,
  'notification aux membres du service engagé');
select tests.ok((select count(*) from public.discord_outbox where event_type = 'crise_activation') = 2, 'message Discord par service engagé');
select tests.login((select agentpn from u));
select tests.ok((select count(*) from public.crise_my_dispositifs() where status = 'actif') = 1, 'onglet ORSEC / NOVI pour le service engagé');
select tests.ok((select consignes from public.crise_dispositifs) like 'Point de regroupement%', 'consignes générales accessibles');
select tests.ok(tests.count('select 1 from public.crise_missions') = 1, 'le service ne voit que ses missions');
select tests.ok(private.crise_actor((select pn from k)), 'un simple membre peut agir pour son service');
select tests.logout();
select tests.login((select chefdirif from u));
select tests.throws($$select public.crise_ack((select d from k), (select pn from k))$$, 'un autre service ne peut pas accuser réception', '42501');
select tests.throws($$select public.crise_mission_status((select m1 from k), 'en_cours')$$, 'un autre service ne met pas à jour une mission', '42501');
select tests.ok(tests.count('select 1 from public.crise_dispositifs') = 0 and tests.count('select 1 from public.crise_my_dispositifs()') = 0, 'service non concerné : aucun accès');
select tests.ok(tests.count('select 1 from public.crise_messages') + tests.count('select 1 from public.crise_missions') + tests.count('select 1 from public.crise_journal where dispositif_id is not null') = 0,
  'service non concerné : ni missions, ni messages, ni journal');
select tests.throws($$select public.crise_rapport_add((select d from k), (select dirif from k), '{"subject":"Intrusion","description":"x","situation":"maitrisee","author_function":"Chef"}')$$,
  'service non concerné : pas de compte rendu', '42501');
select tests.logout();

-- Test 4 — Mobilisation
select tests.login((select reppn from u));
select public.crise_ack((select d from k), (select pn from k));
select public.crise_mobilisation_declare((select d from k), (select pn from k), '{"mob_status":"mobilise","staff_theoretical":"40","staff_mobilized":"32","vehicles":"10","delay":"15 min","difficulties":"Deux véhicules en panne"}');
select public.crise_mission_status((select m1 from k), 'en_cours');
select tests.throws($$select public.crise_mission_status((select m1 from k), 'bloquee')$$, 'blocage sans précision refusé', '22023');
select public.crise_rapport_add((select d from k), (select pn from k), '{"subject":"Périmètre en place","description":"Bouclage effectif.","situation":"maitrisee","author_function":"Chef d''état-major"}');
select tests.logout();
select tests.login((select obs from u));
select tests.ok((select ack_at is not null and staff_mobilized = 32 and mob_status = 'mobilise' from public.crise_services where account_id = (select pn from k) and removed_at is null),
  'la Préfecture voit la mobilisation déclarée');
select tests.ok((select status = 'en_cours' from public.crise_missions where id = (select m1 from k)), 'avancement de la mission visible');
select tests.ok((select count(*) from public.crise_rapports where dispositif_id = (select d from k)) = 1, 'compte rendu horodaté reçu');
select tests.logout();

-- Test 5 — Coordination
select tests.login((select prefet from u));
select public.crise_message_send((select d from k), 'annonce', null, null, null, 'Point de situation', 'Réunion à 18 h.', true);
select public.crise_message_send((select d from k), 'message', (select samu from k), null, null, 'Renfort', 'Prévoyez une deuxième équipe.', false);
select tests.logout();
select tests.login((select agentpn from u));
select tests.ok((select count(*) from public.crise_messages where kind = 'annonce' and important) = 1, 'annonce reçue par les services');
select tests.ok(tests.count($$select 1 from public.crise_messages where kind = 'message'$$) = 0, 'message individuel invisible pour les autres services');
select tests.logout();
select tests.login((select chefsamu from u));
select tests.ok(tests.count($$select 1 from public.crise_messages where kind = 'message'$$) = 1, 'message individuel reçu par le service visé');
update k set dem = public.crise_message_send((select d from k), 'demande', (select samu from k), null, 'renfort', 'Besoin d''ambulances', 'Trois ambulances supplémentaires.');
select tests.throws($$select public.crise_message_send((select d from k), 'annonce', null, null, null, 'X', 'Y')$$, 'un service ne publie pas d''annonce', '42501');
select tests.throws($$select public.crise_message_send((select d from k), 'demande', (select pn from k), null, 'renfort', 'X', 'Y')$$, 'demande au nom d''un autre service refusée', '42501');
select tests.logout();
select tests.ok((select count(*) from public.discord_outbox where event_type = 'crise_demande') = 1, 'demande signalée sur Discord');
select tests.login((select prefet from u));
select tests.ok((select status = 'attente' from public.crise_messages where id = (select dem from k)), 'demande en attente au tableau de bord');
select public.crise_message_send((select d from k), 'reponse', null, (select dem from k), null, null, 'Deux ambulances arrivent.');
select tests.ok((select status = 'repondue' from public.crise_messages where id = (select dem from k)), 'la Préfecture répond');
select tests.logout();
select tests.login((select chefsamu from u));
select tests.ok(exists (select 1 from public.crise_messages where parent_id = (select dem from k) and from_prefecture), 'réponse reçue par le service');
select tests.logout();

-- Documents : visibilité par service
select tests.login((select prefet from u));
update k set doc = public.crise_document_add((select d from k), null, 'Arrêté de périmètre', 'arrete', (select d from k) || '/' || gen_random_uuid() || '/arrete.pdf', 1000, 'application/pdf', array[(select samu from k)]);
select tests.throws($$select public.crise_document_add((select d from k), null, 'X', 'arrete', 'autre/chemin.pdf', 1, 'application/pdf', null)$$, 'chemin hors du dispositif refusé', '22023');
select tests.logout();
select tests.login((select chefpn from u));
select tests.ok(tests.count('select 1 from public.crise_documents') = 0, 'document réservé à un autre service invisible');
select tests.logout();
select tests.login((select chefsamu from u));
select tests.ok(tests.count('select 1 from public.crise_documents') = 1, 'document visible par le service autorisé');
select tests.logout();

-- Changement de représentant pendant le dispositif
select tests.login((select chefpn from u));
select public.crise_fiche_save((select pn from k), '{"rep_grade":"Commandant","rep_last_name":"Bernard","rep_first_name":"Hugo","rep_phone":"555-0199",
  "rep_function":"Chef d''état-major","rep_service":"Police nationale"}');
select tests.logout();
select tests.ok(exists (select 1 from public.crise_journal where dispositif_id = (select d from k) and action = 'representant'), 'changement de représentant tracé dans le dispositif');
select tests.login((select reppn from u));
select tests.ok(private.crise_actor((select pn from k)), 'ancien représentant, toujours membre : garde le droit d''agir');
select tests.logout();

-- Test 6 — Clôture
select tests.login((select prefet from u));
select tests.throws($$select public.crise_close((select d from k), '', now(), 'Préfet', null)$$, 'motif de clôture obligatoire', '22023');
select public.crise_close((select d from k), 'Fin de l''événement', now(), 'Préfet de police', 'Aucune victime.');
select public.crise_bilan_save((select d from k), 'Bilan : intervention réussie.');
select tests.throws($$select public.crise_mission_save((select m1 from k), null, null, '{"title":"Modif"}')$$, 'missions figées après la clôture', '55000');
select tests.logout();
select tests.login((select chefsamu from u));
select tests.ok((select count(*) from public.crise_my_dispositifs() where status = 'actif') = 0, 'onglet actif retiré');
select tests.ok((select count(*) from public.crise_my_dispositifs() where status = 'cloture') = 1, 'historique consultable par le service');
select tests.throws($$select public.crise_rapport_add((select d from k), (select samu from k), '{"subject":"Après","description":"x","situation":"maitrisee","author_function":"Chef"}')$$,
  'plus de compte rendu après la clôture', '55000');
select tests.throws($$select public.crise_mission_status((select m2 from k), 'terminee')$$, 'plus de mise à jour de mission', '55000');
select tests.logout();
select tests.login((select obs from u));
select tests.ok((select status = 'cloture' and bilan is not null and close_authority = 'Préfet de police' from public.crise_dispositifs where id = (select d from k)), 'dispositif archivé avec bilan');
select tests.ok((select count(*) from public.crise_journal where dispositif_id = (select d from k)) >= 12, 'historique complet conservé');
select tests.logout();
select tests.login((select prefet from u));
update public.crise_journal set label = 'x'; delete from public.crise_journal;
select tests.ok(tests.count($$select 1 from public.crise_journal where label = 'x'$$) = 0 and tests.count('select 1 from public.crise_journal') > 0, 'journal ni modifiable ni supprimable par un utilisateur');
select tests.logout();
select tests.throws($$update public.crise_journal set label = 'x'$$, 'journal non modifiable même par le propriétaire de la base', '42501');
select tests.throws($$delete from public.crise_journal$$, 'journal non supprimable', '42501');

-- Réactivation tracée
select tests.login((select prefet from u));
select tests.throws($$select public.crise_reactivate((select d from k), '')$$, 'motif de réactivation obligatoire', '22023');
select public.crise_reactivate((select d from k), 'Réplique');
select tests.ok((select status = 'actif' and closed_at is null from public.crise_dispositifs where id = (select d from k)), 'dispositif réactivé');
select tests.ok(exists (select 1 from public.crise_journal where dispositif_id = (select d from k) and action = 'reactivation' and details -> 'cloture_precedente' ->> 'motif' = 'Fin de l''événement'),
  'réactivation tracée avec la clôture précédente');
-- Retrait d'un service : il perd l'accès.
select public.crise_services_set((select d from k), array[(select pn from k)]);
select tests.logout();
select tests.login((select chefsamu from u));
select tests.ok(tests.count('select 1 from public.crise_dispositifs') = 0, 'service retiré : plus d''accès');
select tests.logout();
