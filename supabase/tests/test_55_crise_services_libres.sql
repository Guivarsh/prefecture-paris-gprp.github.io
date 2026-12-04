-- Dispositif depuis un modèle : service coché hors des suggestions du modèle.
create temp table u as select tests.create_user('Préfet services libres', '100000000000000551') as prefet;
grant select on u to authenticated;
select tests.approve((select prefet from u), array['crise.read', 'crise.manage', 'budget.manage']);
create temp table k(bspp uuid, tri uuid, d uuid); grant all on k to authenticated;

select tests.login((select prefet from u));
insert into k(bspp, tri) select public.budget_account_save(null, 'BSPP libres', null, true, 1), public.budget_account_save(null, 'Tribunal libres', null, true, 2);
update k set d = public.crise_dispositif_from_modele((select id from public.crise_modeles where code = 'SC-INCENDIE-IMM'), '{"name":"Feu libre","type":"ORSEC"}',
  jsonb_build_array(jsonb_build_object('key', 'pompiers', 'account_id', (select bspp from k)), jsonb_build_object('key', '', 'account_id', (select tri from k))), '[]');
select tests.ok((select not required and modele_key = 'pompiers' from public.crise_services where dispositif_id = (select d from k) and account_id = (select bspp from k)),
  'service suggéré : repris avec sa clé');
select tests.ok((select not required and modele_key is null and instructions is null from public.crise_services where dispositif_id = (select d from k) and account_id = (select tri from k)),
  'service hors suggestions : ajouté comme facultatif');
select tests.throws($$select public.crise_dispositif_from_modele((select id from public.crise_modeles where code = 'SC-INCENDIE-IMM'), '{"name":"Feu clé inconnue","type":"ORSEC"}',
  jsonb_build_array(jsonb_build_object('key', 'inconnu', 'account_id', (select tri from k))), '[]')$$, 'clé inconnue refusée', '22023');
select tests.logout();
