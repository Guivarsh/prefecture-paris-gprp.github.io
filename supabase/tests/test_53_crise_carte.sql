-- Gestion de crise : carte opérationnelle.
create temp table u as select
  tests.create_user('Préfet carte', '100000000000000531') as prefet,
  tests.create_user('Admin réglages', '100000000000000532') as admin,
  tests.create_user('Chef police carte', '620000000000000531') as chef,
  tests.create_user('Agent SAMU carte', '630000000000000531') as samu;
grant select on u to authenticated;
select tests.approve((select prefet from u), array['crise.read', 'crise.manage', 'budget.manage']);
select tests.approve((select admin from u), array['admin.settings']);
create temp table k(pn uuid, sm uuid, c1 uuid, c2 uuid, d uuid, z uuid, t uuid, hidden uuid); grant all on k to authenticated;

select tests.login((select prefet from u));
insert into k(pn, sm) select public.budget_account_save(null, 'Police carte', null, true, 1), public.budget_account_save(null, 'SAMU carte', null, true, 2);
select public.budget_member_add((select pn from k), '620000000000000531', 'Chef', 'responsable');
select public.budget_member_add((select sm from k), '630000000000000531', 'Agent', 'membre');
select tests.logout();

-- Paramètres : fonds de carte.
select tests.login((select admin from u));
update k set c1 = public.crise_carte_fond_save(null, '{"name":"Los Santos","path":"fonds/11111111-1111-1111-1111-111111111111/ls.jpg","width":"8192","height":"8192"}');
update k set c2 = public.crise_carte_fond_save(null, '{"name":"Paris","path":"fonds/22222222-2222-2222-2222-222222222222/paris.png","width":"4000","height":"3000","is_default":true}');
select tests.ok((select is_default from public.crise_cartes where id = (select c2 from k)) and not (select is_default from public.crise_cartes where id = (select c1 from k)),
  'une seule carte par défaut');
select tests.ok(private.can_read_crise_map_file('fonds/22222222-2222-2222-2222-222222222222/paris.png'), 'l''administrateur lit les fonds');
select tests.throws($$select public.crise_carte_element_save(null, gen_random_uuid(), '{"kind":"icone"}')$$, 'admin.settings ne dessine pas', '42501');
select tests.logout();
select tests.login((select chef from u));
select tests.throws($$select public.crise_carte_fond_save(null, '{"name":"X","path":"fonds/33333333-3333-3333-3333-333333333333/x.png","width":"100","height":"100"}')$$,
  'un service ne gère pas les fonds', '42501');
select tests.logout();

-- Dessin sur un dispositif.
select tests.login((select prefet from u));
update k set d = public.crise_dispositif_save(null, '{"name":"Feu entrepôt","type":"ORSEC"}');
select public.crise_services_set((select d from k), array[(select pn from k)]);
select public.crise_dispositif_carte((select d from k), (select c2 from k));
update k set z = public.crise_carte_element_save(null, (select d from k), '{"kind":"zone","geom":{"points":[[10,10],[10,200],[150,200]]},"color":"#ff0000","title":"Zone d''exclusion","description":"Accès interdit"}');
update k set t = public.crise_carte_element_save(null, (select d from k), '{"kind":"texte","geom":{"point":[50,60]},"title":"PC de crise"}');
update k set hidden = public.crise_carte_element_save(null, (select d from k), '{"kind":"icone","icon":"police","geom":{"point":[5,5]},"title":"Équipe d''intervention","visible_services":false}');
select tests.throws($$select public.crise_carte_element_save(null, (select d from k), '{"kind":"zone","geom":{"points":[[1,1],[2,2]]}}')$$, 'zone : trois points au moins', '22023');
select tests.throws($$select public.crise_carte_element_save(null, (select d from k), '{"kind":"texte","geom":{"point":[1,1]}}')$$, 'annotation sans texte refusée', '22023');
select tests.throws($$select public.crise_carte_element_save(null, (select d from k), '{"kind":"icone","geom":{"point":["a",1]}}')$$, 'coordonnées contrôlées', '22023');
select tests.throws($$select public.crise_carte_element_save(null, (select d from k), '{"kind":"cercle","geom":{"center":[1,1],"radius":-3}}')$$, 'rayon contrôlé', '22023');
select public.crise_carte_element_save((select z from k), null, '{"geom":{"points":[[20,20],[20,220],[160,220],[160,20]]}}');
select tests.ok((select jsonb_array_length(geom -> 'points') = 4 and title = 'Zone d''exclusion' from public.crise_carte_elements where id = (select z from k)),
  'déplacement : géométrie mise à jour, texte conservé');
select tests.logout();

-- En préparation, les services ne voient rien.
select tests.login((select chef from u));
select tests.ok(tests.count('select 1 from public.crise_carte_elements') = 0, 'carte invisible avant activation');
select tests.logout();
select tests.login((select prefet from u));
select public.crise_activate((select d from k));
select tests.logout();
select tests.login((select chef from u));
select tests.ok(tests.count('select 1 from public.crise_carte_elements') = 2, 'service engagé : éléments visibles, élément réservé masqué');
select tests.ok(tests.count('select 1 from public.crise_cartes') = 2, 'service : fonds de carte lisibles');
select tests.throws($$select public.crise_carte_element_remove((select z from k))$$, 'un service ne modifie pas la carte', '42501');
select tests.logout();
select tests.login((select samu from u));
select tests.ok(tests.count('select 1 from public.crise_carte_elements') = 0, 'service non engagé : rien');
select tests.logout();

select tests.login((select prefet from u));
select public.crise_carte_element_remove((select z from k));
select tests.ok((select removed_at is not null from public.crise_carte_elements where id = (select z from k)), 'suppression tracée');
select tests.ok(exists (select 1 from public.crise_journal where dispositif_id = (select d from k) and action = 'carte_retrait'), 'journal de la carte');
select public.crise_close((select d from k), 'Fin', null, 'Préfet', null);
select tests.throws($$select public.crise_carte_element_save(null, (select d from k), '{"kind":"icone","geom":{"point":[1,1]}}')$$, 'dispositif clôturé : carte figée', '55000');
select tests.logout();
