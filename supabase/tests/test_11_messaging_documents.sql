-- §29 / §31 / §41 Messagerie et documents
create temp table u as select
  tests.create_user('Alice', '600000000000000001') as alice,
  tests.create_user('Bob', '600000000000000002') as bob,
  tests.create_user('Carla', '600000000000000003') as carla,
  tests.create_user('Doc', '600000000000000004') as doc,
  tests.create_user('Attente', '600000000000000005') as pending;
grant select on u to authenticated;
select tests.approve((select alice from u), array['messages.services', 'documents.read']);
select tests.approve((select bob from u), array['documents.read']);
select tests.approve((select carla from u), array[]::text[]);
select tests.approve((select doc from u), array['documents.read', 'documents.write', 'documents.archive']);
update public.profiles set service_id = (select id from public.services where code = 'sdlp') where id in ((select alice from u), (select bob from u));

create temp table k(direct uuid, svc uuid, d1 uuid, d2 uuid, d3 uuid); grant all on k to authenticated;
-- Messages directs
select tests.login((select alice from u));
insert into k(direct) select public.conversation_open_direct((select bob from u));
select tests.ok(public.conversation_open_direct((select bob from u)) = (select direct from k), 'un seul fil direct par paire');
select public.message_send((select direct from k), 'Bonjour Bob, dossier confidentiel ci-joint');
update k set svc = public.conversation_create('service', 'SDLP — coordination', array[(select id from public.services where code = 'sdlp')], '{}');
select public.message_send((select svc from k), 'Réunion à 21h');
select tests.throws($$select public.message_send((select direct from k), '', '[{"path":"autre-conversation/x.pdf","name":"x.pdf"}]')$$, 'pièce jointe hors conversation refusée', '42501');
select tests.logout();

select tests.login((select bob from u));
select tests.ok((select count(*) from public.my_conversations()) = 2, 'Bob voit le fil direct et la conversation de son service');
select tests.ok((select unread from public.my_conversations() where id = (select direct from k)) = 1, 'statut non lu');
select tests.ok((select count(*) from public.notifications where category = 'messagerie' and body is null and title not like '%confidentiel%') >= 1,
  'notification sans divulgation du contenu');
select public.conversation_mark_read((select direct from k));
select tests.ok((select unread from public.my_conversations() where id = (select direct from k)) = 0, 'marquage lu');
select public.message_send((select direct from k), 'Bien reçu');
select tests.throws($$select public.conversation_create('service', 'X', array[(select id from public.services limit 1)], '{}')$$, 'créer une conversation de service exige messages.services', '42501');
select tests.logout();

select tests.login((select carla from u));
select tests.ok((select count(*) from public.messages) = 0, 'conversations privées illisibles pour un non-participant');
select tests.ok((select count(*) from public.my_conversations()) = 0, '… et absentes de sa liste');
select tests.throws($$select public.message_send((select direct from k), 'intrusion')$$, 'écriture refusée à un non-participant', '42501');
select tests.logout();
select tests.ok((select count(*) from public.messages where conversation_id = (select direct from k)) = 2, 'historique conservé');
select tests.throws($$update public.messages set body = 'x'$$, 'un message ne peut pas être modifié', '42501');

-- Pièces jointes privées
insert into storage.objects(bucket_id, name) values ('message-files', (select direct from k)::text || '/piece.pdf');
select tests.login((select carla from u));
select tests.ok((select count(*) from storage.objects where bucket_id = 'message-files') = 0, 'pièce jointe inaccessible à un non-participant');
select tests.logout();
select tests.login((select bob from u));
select tests.ok((select count(*) from storage.objects where bucket_id = 'message-files') = 1, 'pièce jointe accessible aux participants');
select tests.logout();

-- Compte en attente
select tests.login((select pending from u));
select tests.throws($$select public.conversation_open_direct((select alice from u))$$, 'un compte en attente n''accède pas à la messagerie', '42501');
select tests.logout();

-- Documents : droits de consultation, versions, stockage privé, archivage
select tests.login((select doc from u));
update k set d1 = public.document_create('{"title":"Note de service n°1","category":"note_service","visibility":"tous"}'),
             d2 = public.document_create(jsonb_build_object('title', 'Procédure SDLP', 'category', 'securite', 'visibility', 'services',
               'visibility_services', jsonb_build_array((select id from public.services where code = 'sdlp')))),
             d3 = public.document_create('{"title":"Barème confidentiel","category":"fiscal","visibility":"tous"}');
select public.document_add_version((select d1 from k), (select d1 from k)::text || '/v1-note.pdf', 'note.pdf', 'application/pdf', 1200, null);
select public.document_add_version((select d1 from k), (select d1 from k)::text || '/v2-note.pdf', 'note.pdf', 'application/pdf', 1300, 'Correction');
select tests.throws($$select public.document_add_version((select d1 from k), 'autre/v3.pdf', 'x.pdf', 'application/pdf', 1, null)$$, 'chemin hors du dossier du document refusé', '42501');
select tests.logout();
select tests.ok((select visibility = 'permission' and visibility_permission = 'finance.read' from public.documents where id = (select d3 from k)),
  'un document fiscal n''est jamais rendu public');
select tests.ok((select current_version from public.documents where id = (select d1 from k)) = 2
  and (select count(*) from public.document_versions where document_id = (select d1 from k)) = 2, 'versionnage : les versions précédentes sont conservées');
insert into storage.objects(bucket_id, name) values ('documents', (select d1 from k)::text || '/v1-note.pdf'), ('documents', (select d3 from k)::text || '/v1-bareme.pdf');

select tests.login((select bob from u));
select tests.ok((select count(*) from public.documents) = 2, 'accès autorisé : document public et document de son service');
select tests.ok((select count(*) from public.documents where id = (select d3 from k)) = 0, 'accès refusé : document fiscal sans permission');
select tests.ok((select count(*) from storage.objects where bucket_id = 'documents') = 1, 'stockage privé : seul le fichier autorisé est accessible');
select tests.throws($$insert into storage.objects(bucket_id, name) values ('documents', (select d1 from k)::text || '/pirate.pdf')$$, 'dépôt refusé sans documents.write', '42501');
select tests.logout();
select tests.login((select carla from u));
select tests.ok((select count(*) from public.documents) = 0, 'sans documents.read : aucun document');
select tests.logout();

select tests.login((select doc from u));
select tests.throws($$select public.document_archive((select d1 from k), '')$$, 'archivage sans motif refusé', '22023');
select public.document_archive((select d1 from k), 'Remplacée par la note n°2');
select tests.throws($$select public.document_add_version((select d1 from k), (select d1 from k)::text || '/v3.pdf', 'x.pdf', 'application/pdf', 1, null)$$, 'pas de nouvelle version sur un document archivé', '22023');
select tests.logout();
select tests.ok((select status = 'archive' from public.documents where id = (select d1 from k)), 'archivage');
select tests.throws($$delete from public.document_versions where document_id = (select d1 from k)$$, 'une version ne peut pas être supprimée', '42501');
select tests.ok((select count(*) from public.audit_log where entity = 'documents') >= 5, 'actions documentaires auditées');
