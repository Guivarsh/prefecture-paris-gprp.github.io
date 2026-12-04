-- Aperçu « Voir en tant que » (lecture seule).
-- Chaque « requête » simulée est isolée dans un point de sauvegarde (le fichier
-- entier tourne déjà dans une transaction).
create temp table u as select
  tests.create_user('Admin aperçu', '100000000000000541') as admin,
  tests.create_user('Second admin aperçu', '100000000000000542') as admin2,
  tests.create_user('Agent sans droit', '100000000000000543') as agent,
  tests.create_user('Patron aperçu', '640000000000000541') as patron;
grant select on u to authenticated;
select tests.approve((select admin from u), array['admin.view_as', 'admin.users']);
select tests.approve((select admin2 from u), array['admin.view_as']);
select tests.approve((select agent from u), array['budget.read']);
select tests.approve((select patron from u), array[]::text[]);

-- Catalogue et attribution d'office.
select tests.ok(exists (select 1 from public.permissions where code = 'admin.view_as' and sensitive), 'permission admin.view_as sensible');

-- Liste des comptes.
select tests.login((select agent from u));
select tests.throws($$select public.view_as_targets()$$, 'sans permission : liste refusée', '42501');
select tests.throws($$select public.view_as_start((select patron from u))$$, 'sans permission : aperçu refusé', '42501');
select tests.logout();

select tests.login((select admin from u));
select tests.ok(jsonb_array_length(public.view_as_targets() -> 'people') >= 4, 'liste des comptes');
select tests.ok((select (e ->> 'allowed')::boolean = false from jsonb_array_elements(public.view_as_targets() -> 'people') e where e ->> 'id' = (select admin2 from u)::text),
  'un autre administrateur des aperçus n''est pas proposé');
select tests.throws($$select public.view_as_start((select admin from u))$$, 'pas d''aperçu sur soi-même', '22023');
select tests.throws($$select public.view_as_start((select admin2 from u))$$, 'pas d''aperçu sur un administrateur des aperçus', '42501');
select tests.ok(public.view_as_start((select patron from u)) ->> 'name' = 'Patron aperçu', 'aperçu ouvert');

-- Requête sans en-tête : identité inchangée.
select set_config('request.headers', '{}', false);
select public.view_as_pre_request();
select tests.ok(auth.uid() = (select admin from u), 'sans en-tête : identité réelle');

-- Requête avec en-tête : identité substituée, lecture seule.
savepoint req;
select set_config('request.headers', json_build_object('x-view-as', (select patron from u))::text, true);
select public.view_as_pre_request();
select tests.ok(auth.uid() = (select patron from u), 'avec en-tête : identité de la personne');
select tests.ok(private.view_as_real() = (select admin from u), 'identité réelle conservée');
select tests.ok(not private.has_perm('admin.users'), 'droits de la personne, pas ceux de l''administrateur');
select tests.ok(current_setting('transaction_read_only') = 'on', 'transaction en lecture seule');
select tests.throws($$select public.view_as_stop()$$, 'impossible de quitter avec l''en-tête', '42501');
select tests.throws($$update public.profiles set rp_name = 'Piraté' where id = auth.uid()$$, 'aucune écriture pendant l''aperçu', '25006');
rollback to savepoint req;
select tests.ok(auth.uid() = (select admin from u), 'identité rétablie après la requête');

-- En-tête pour un autre compte que l'aperçu ouvert.
savepoint req;
select set_config('request.headers', json_build_object('x-view-as', (select agent from u))::text, true);
select tests.throws($$select public.view_as_pre_request()$$, 'en-tête sans aperçu ouvert refusé', '42501');
rollback to savepoint req;
select tests.logout();

-- Un autre utilisateur ne peut pas réutiliser l'aperçu de l'administrateur.
select tests.login((select agent from u));
savepoint req;
select set_config('request.headers', json_build_object('x-view-as', (select patron from u))::text, true);
select tests.throws($$select public.view_as_pre_request()$$, 'en-tête forgé par un autre compte refusé', '42501');
rollback to savepoint req;
select tests.logout();

-- Fin de l'aperçu.
select tests.login((select admin from u));
select public.view_as_stop();
savepoint req;
select set_config('request.headers', json_build_object('x-view-as', (select patron from u))::text, true);
select tests.throws($$select public.view_as_pre_request()$$, 'aperçu terminé : en-tête refusé', '42501');
rollback to savepoint req;
select set_config('request.headers', '', false);
select tests.logout();
select tests.ok((select count(*) from public.audit_log where action = 'view_as_start' and entity_id = (select patron from u)::text) = 1, 'ouverture journalisée');
select tests.ok((select ended_at is not null from public.view_as_sessions where target_id = (select patron from u)), 'aperçu clos en base');
