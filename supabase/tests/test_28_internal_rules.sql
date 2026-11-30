-- Règlement intérieur
create temp table u as select tests.create_user('Redac', '100000000000000121') as ed, tests.create_user('Agent', '100000000000000122') as agent,
  tests.create_user('Attente', '100000000000000123') as pending;
grant select on u to authenticated;
select tests.approve((select ed from u), array['reglement.manage']);
select tests.approve((select agent from u), array[]::text[]);
create temp table k(a uuid, b uuid); grant all on k to authenticated;
select tests.login((select ed from u));
insert into k(a) select public.rules_section_save(null, 'Tenue', '#1f3a8a', '{"type":"doc","content":[{"type":"paragraph","content":[{"type":"text","text":"Tenue correcte exigée."}]}]}');
update k set b = public.rules_section_save(null, 'Horaires', '#b91c1c', '{"type":"doc","content":[]}');
select tests.throws($$select public.rules_section_save(null, ' ', '#000000', '{"type":"doc"}')$$, 'titre obligatoire', '22023');
select tests.throws($$select public.rules_section_save(null, 'X', '#000000', '{"type":"autre"}')$$, 'contenu invalide', '22023');
select public.rules_section_save((select a from k), 'Tenue et comportement', '#1f3a8a', '{"type":"doc","content":[]}');
select public.rules_section_move((select b from k), -1);
select tests.ok((select string_agg(title, ',' order by sort_order) from public.rules_sections) = 'Horaires,Tenue et comportement', 'ordre des catégories modifiable');
select public.rules_section_delete((select b from k));
select tests.ok((select string_agg(action, ',' order by created_at, action) from public.rules_history) like '%suppression%' and (select count(*) from public.rules_history) = 4, 'historique complet (créations, modification, suppression)');
select tests.logout();
select tests.login((select agent from u));
select tests.ok((select count(*) from public.rules_sections) = 1, 'règlement lisible par un agent');
select tests.ok((select count(*) from public.rules_history) = 0, 'historique réservé aux rédacteurs');
select tests.throws($$select public.rules_section_save(null, 'X', '#000000', '{"type":"doc"}')$$, 'modification réservée', '42501');
select tests.logout();
select tests.login((select pending from u));
select tests.ok((select count(*) from public.rules_sections) = 0, 'compte non validé : rien');
select tests.logout();
