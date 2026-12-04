-- Gestion de crise : bibliothèque de dispositifs préconfigurés.
create temp table u as select
  tests.create_user('Préfet modèles', '100000000000000521') as prefet,
  tests.create_user('Observateur modèles', '100000000000000522') as obs,
  tests.create_user('Chef pompiers', '610000000000000521') as chefbspp;
grant select on u to authenticated;
select tests.approve((select prefet from u), array['crise.read', 'crise.manage', 'budget.manage']);
select tests.approve((select obs from u), array['crise.read']);
create temp table k(bspp uuid, pol uuid, samu uuid, m uuid, m2 uuid, d uuid, mpol uuid); grant all on k to authenticated;

select tests.login((select prefet from u));
insert into k(bspp, pol, samu) select public.budget_account_save(null, 'BSPP modèles', null, true, 1),
  public.budget_account_save(null, 'Police nationale modèles', null, true, 2), public.budget_account_save(null, 'SAMU modèles', null, true, 3);
select public.budget_member_add((select bspp from k), '610000000000000521', 'Chef BSPP', 'responsable');
select tests.ok((select count(*) >= 40 from public.crise_modeles where builtin and active), 'bibliothèque fournie');
select tests.ok((select count(distinct category) = 8 from public.crise_modeles), 'les huit catégories sont couvertes');
select tests.ok(not exists (select 1 from public.crise_modeles where jsonb_array_length(missions) = 0 or jsonb_array_length(services) = 0
  or description is null or objective is null or trigger_conditions is null or closure_conditions is null or consignes is null), 'aucun modèle réduit à un titre');
update k set m = (select id from public.crise_modeles where code = 'SC-INCENDIE-IMM');

-- Création depuis un modèle : copie, services, missions, champs spécifiques.
update k set d = public.crise_dispositif_from_modele((select m from k),
  '{"name":"Feu rue de Rivoli","type":"ORSEC","gravity":"grave","priority":"critique","zones":[{"lieu":"12 rue de Rivoli","population":"40 résidents"},{"lieu":"Immeuble voisin"}],
    "alert":{"origine":"Appel 18","service":"BSPP","confirmation":"confirmee"},"specific":{"type_batiment":"Immeuble R+6","propagation":"en_cours"}}',
  jsonb_build_array(jsonb_build_object('key', 'pompiers', 'account_id', (select bspp from k)), jsonb_build_object('key', 'police', 'account_id', (select pol from k))),
  (select missions from public.crise_modeles where code = 'SC-INCENDIE-IMM'));
select tests.ok((select status = 'preparation' and famille = 'incendie' and category = 'secours' and gravity = 'grave' and jsonb_array_length(zones) = 2
  and alert ->> 'confirmation' = 'confirmee' and specific ->> 'type_batiment' = 'Immeuble R+6' and modele_snapshot ->> 'code' = 'SC-INCENDIE-IMM'
  from public.crise_dispositifs where id = (select d from k)), 'dispositif créé avec la copie du modèle et ses champs spécifiques');
select tests.ok((select count(*) = 2 and not bool_or(required) from public.crise_services where dispositif_id = (select d from k)), 'services recommandés repris, aucun obligatoire');
select tests.ok(not exists (select 1 from public.crise_modeles m, jsonb_array_elements(m.services) s where (s ->> 'required')::boolean), 'aucun service obligatoire dans les modèles');
select tests.ok((select count(*) = 3 from public.crise_missions where dispositif_id = (select d from k)), 'missions des services retenus seulement (SAMU non retenu)');
select tests.ok((select count(*) = 3 and bool_and(due_at is null and due_minutes is not null) from public.crise_missions where dispositif_id = (select d from k)),
  'échéances relatives en attente d''activation');
select tests.throws($$select public.crise_dispositif_save((select d from k), '{"name":"Feu","type":"ORSEC","alert":{"confirmation":"peut-etre"}}')$$, 'situation contrôlée', '22023');
select tests.throws($$select public.crise_dispositif_save((select d from k), '{"name":"Feu","type":"ORSEC","specific":{"Bad Key":"x"}}')$$, 'champ spécifique contrôlé', '22023');

-- Modifier le modèle n'affecte pas le dispositif déjà créé.
select public.crise_modele_save((select m from k), (select to_jsonb(x) - 'id' || '{"name":"Incendie modifié","consignes":"Nouvelles consignes"}' from public.crise_modeles x where id = (select m from k)));
select tests.ok((select version = 2 and name = 'Incendie modifié' from public.crise_modeles where id = (select m from k)), 'modèle versionné');
select tests.ok((select consignes <> 'Nouvelles consignes' and modele_snapshot ->> 'name' <> 'Incendie modifié' and modele_version = 1
  from public.crise_dispositifs where id = (select d from k)), 'dispositif indépendant du modèle modifié');
select tests.throws($$select public.crise_modele_save(null, '{"name":"Mauvais","services":[{"key":"a","label":"A"}],"missions":[{"title":"Mission x","service":"b"}]}')$$,
  'mission vers un service absent refusée', '22023');
update k set m2 = public.crise_modele_save(null, '{"name":"Exercice","category":"secours","famille":"generique","services":[{"key":"a","label":"Service A"}],"missions":[]}');
select public.crise_modele_set_active((select m2 from k), false);
select tests.throws($$select public.crise_dispositif_from_modele((select m2 from k), '{"name":"Exercice","type":"ORSEC"}', '[]', '[]')$$, 'modèle archivé inutilisable', 'P0002');

-- Activation : échéances calculées ; même moteur que les autres dispositifs.
select public.crise_activate((select d from k));
update k set mpol = (select id from public.crise_missions where dispositif_id = (select d from k) and account_id = (select pol from k) limit 1);
select tests.ok((select bool_and(due_at is not null) from public.crise_missions where dispositif_id = (select d from k)), 'échéances fixées à l''activation');
select tests.logout();

-- Compte rendu rattaché à une mission.
select tests.login((select chefbspp from u));
select tests.ok(tests.count('select 1 from public.crise_modeles') = 0, 'un service ne voit pas la bibliothèque');
select public.crise_rapport_add((select d from k), (select bspp from k), jsonb_build_object('subject', 'Feu circonscrit', 'description', 'Deux étages touchés',
  'author_function', 'Chef de groupe', 'situation', 'evolution', 'mission_id', (select id from public.crise_missions where dispositif_id = (select d from k) and account_id = (select bspp from k) limit 1)));
select tests.ok((select mission_id is not null from public.crise_rapports where dispositif_id = (select d from k)), 'compte rendu de mission');
select tests.throws($$select public.crise_rapport_add((select d from k), (select bspp from k), jsonb_build_object('subject', 'Autre mission', 'description', 'Y', 'author_function', 'Z',
  'situation', 'evolution', 'mission_id', (select mpol from k)))$$,
  'mission d''un autre service refusée', '22023');
select tests.logout();

select tests.login((select obs from u));
select tests.ok(tests.count('select 1 from public.crise_modeles') >= 40, 'la Préfecture consulte la bibliothèque');
select tests.throws($$select public.crise_modele_save(null, '{"name":"Test"}')$$, 'consultation seule', '42501');
select tests.throws($$select public.crise_dispositif_from_modele((select m from k), '{"name":"Test","type":"ORSEC"}', '[]', '[]')$$, 'consultation seule : pas de création', '42501');
select tests.logout();
