-- Espace informations
create temp table u as select tests.create_user('Pref', '100000000000000111') as pub, tests.create_user('Fin', '100000000000000112') as fin,
  tests.create_user('Agent', '100000000000000113') as agent, tests.create_user('Patron', '500000000000000111') as boss,
  tests.create_user('Attente', '100000000000000114') as pending;
grant select on u to authenticated;
select tests.approve((select pub from u), array['info.publish', 'companies.manage']);
select tests.approve((select fin from u), array['info.companies']);
select tests.approve((select agent from u), array[]::text[]);
create temp table k(c uuid, a1 uuid, a2 uuid, a3 uuid); grant all on k to authenticated;
insert into storage.objects(bucket_id, name) values ('announcements', '55555555-5555-5555-5555-555555555555/affiche.png'), ('announcements', '66666666-6666-6666-6666-666666666666/note.pdf');

select tests.login((select pub from u));
insert into k(c) select public.company_create('Bahamas', null, '500000000000000111', 'Patron', 'aucune', null, 't');
update k set a1 = public.announcement_save(null, 'note_service', 'Tenue réglementaire', E'Rappel : **tenue** obligatoire.\n- badge\n- arme', 'prefecture', true, true, null,
  '[{"path":"55555555-5555-5555-5555-555555555555/affiche.png","name":"affiche.png","mime":"image/png","size":1200},{"path":"66666666-6666-6666-6666-666666666666/note.pdf","name":"note.pdf","mime":"application/pdf","size":5000}]');
select tests.throws($$select public.announcement_save(null, 'information', 'X', 'Y', 'entreprises', false, false, null, null)$$, 'annonce aux entreprises réservée aux finances', '42501');
select tests.throws($$select public.announcement_save(null, 'information', ' ', 'Y', 'prefecture', false, false, null, null)$$, 'titre obligatoire', '22023');
select tests.throws($$select public.announcement_save(null, 'information', 'X', '', 'prefecture', false, false, null, null)$$, 'contenu obligatoire', '22023');
select tests.throws($$select public.announcement_save(null, 'information', 'X', 'Y', 'prefecture', false, false, null, '[{"path":"../x","name":"x"}]')$$, 'fichier invalide', '22023');
update k set a3 = public.announcement_save(null, 'information', 'Ancienne', 'Périmée', 'prefecture', true, false, current_date - 1, null);
select tests.logout();

select tests.login((select fin from u));
update k set a2 = public.announcement_save(null, 'information', 'Déclarations de la semaine 49', 'Les déclarations ouvrent lundi.', 'entreprises', true, false, null, null);
select tests.throws($$select public.announcement_archive((select a1 from k), true)$$, 'pas d''archivage d''une note de la Préfecture', '42501');
select tests.logout();

select tests.login((select agent from u));
select tests.ok((select count(*) from public.announcements) = 1, 'l''agent voit la note de service, pas l''annonce aux entreprises ni la périmée');
select tests.ok((select count(*) from public.announcement_files) = 2 and (select count(*) filter (where is_image) from public.announcement_files) = 1, 'image et fichier joints');
select tests.ok((select array_agg(id) from public.announcements_popup()) = array[(select a1 from k)], 'fenêtre à la connexion');
select public.announcement_mark_read((select a1 from k));
select tests.ok((select count(*) from public.announcements_popup()) = 0, 'plus de fenêtre une fois lue');
select tests.throws($$select public.announcement_mark_read((select a2 from k))$$, 'annonce d''entreprise inaccessible', 'P0002');
select tests.logout();

select tests.login((select boss from u));
select tests.ok((select array_agg(title) from public.announcements) = array['Déclarations de la semaine 49'], 'le dirigeant voit l''annonce aux entreprises seulement');
select tests.ok((select count(*) from public.announcements_popup()) = 1, 'fenêtre pour le dirigeant');
select tests.logout();
select tests.login((select pending from u));
select tests.ok((select count(*) from public.announcements) = 0 and (select count(*) from public.announcements_popup()) = 0, 'compte en attente sans entreprise : rien');
select tests.logout();

select tests.login((select pub from u));
select public.announcement_save((select a1 from k), 'note_service', 'Tenue réglementaire (modifiée)', 'Nouveau texte', 'prefecture', true, true, null,
  '[{"path":"66666666-6666-6666-6666-666666666666/note.pdf","name":"note.pdf","mime":"application/pdf","size":5000}]', true);
select tests.ok((select count(*) from public.announcement_files) = 1, 'fichier retiré à la modification');
select tests.ok(public.announcement_read_count((select a1 from k)) = 0, 'lectures remises à zéro : la fenêtre réapparaît');
select public.announcement_archive((select a1 from k), true);
select tests.logout();
select tests.login((select agent from u));
select tests.ok((select count(*) from public.announcements) = 0, 'archivée : plus visible');
select tests.logout();
