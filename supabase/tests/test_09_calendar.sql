-- §19-21 / §41 Calendrier, disponibilités, transmission à la Sécurité
create temp table u as select
  tests.create_user('Accueil', '100000000000000020') as accueil,
  tests.create_user('Direction', '100000000000000021') as direction,
  tests.create_user('Hôte', '400000000000000030') as host,
  tests.create_user('Sécurité', '100000000000000022') as secu,
  tests.create_user('Autre', '400000000000000031') as other;
grant select on u to authenticated;
select tests.approve((select accueil from u), array['calendar.read', 'calendar.write', 'rh.write']);
select tests.approve((select direction from u), array['calendar.read', 'calendar.write', 'calendar.override']);
select tests.approve((select host from u), array[]::text[]);
select tests.approve((select secu from u), array['security.visitors']);
select tests.approve((select other from u), array[]::text[]);

-- Lundi prochain (Europe/Paris)
create temp table t as select (date_trunc('week', now() at time zone 'Europe/Paris')::date + 7) as mon;
grant select on t to authenticated;
create or replace function pg_temp.at(p_day int, p_time text) returns timestamptz language sql as $$
  select ((select mon from t) + p_day - 1 + p_time::time) at time zone 'Europe/Paris' $$;

create temp table k(host_agent uuid, other_agent uuid, a1 uuid, a2 uuid); grant all on k to authenticated;
select tests.login((select accueil from u));
insert into k(host_agent) select public.rh_agent_save(null, '{"last_name":"Feuillate","first_name":"Mathéo","discord_id":"400000000000000030"}', false, null);
update k set other_agent = public.rh_agent_save(null, '{"last_name":"Petit","first_name":"Jean","discord_id":"400000000000000031"}', false, null);
select tests.throws($$select public.availability_save((select host_agent from k), true, 30, null, '[]')$$,
  'on ne modifie pas les disponibilités d''un autre sans dérogation', '42501');
select tests.logout();

-- L'employé définit ses propres plages, dont une plage de nuit (sauvegarde : 21:30 → 01:00)
select tests.login((select host from u));
select public.availability_save((select host_agent from k), true, 30, 'Prévenir 72 h avant',
  '[{"weekday":1,"start":"20:00","end":"23:00"},{"weekday":1,"start":"23:30","end":"23:59"},{"weekday":5,"start":"21:30","end":"01:00"}]');
select tests.throws($$select public.availability_save((select other_agent from k), true, 30, null, '[]')$$, 'un employé ne modifie que ses disponibilités', '42501');
select tests.logout();
select tests.ok((select count(*) from public.availability_slots where agent_id = (select host_agent from k)) = 3, 'plusieurs plages par jour enregistrées');
select tests.ok(private.availability_problem((select host_agent from k), pg_temp.at(5, '23:30'), pg_temp.at(5, '23:30') + interval '1 hour') is null,
  'plage de nuit : vendredi 23:30 → samedi 00:30 accepté');
select tests.ok(private.availability_problem((select host_agent from k), pg_temp.at(1, '18:00'), pg_temp.at(1, '18:30')) is not null, 'hors plage détecté');

select tests.login((select accueil from u));
update k set a1 = public.appointment_save(null, jsonb_build_object('visitor_last_name', 'Morel', 'visitor_first_name', 'Lucas',
  'organization', 'Grand Paris Evènement', 'reason', 'Dépôt de dossier', 'starts_at', pg_temp.at(1, '20:30'), 'duration_minutes', 30,
  'host_agent_id', (select host_agent from k), 'expected_visitor', true));
select tests.ok((select ref ~ '^RDV-' and status = 'prevu' from public.appointments where id = (select a1 from k)), 'rendez-vous créé');
select tests.throws($$select public.appointment_save(null, jsonb_build_object('visitor_last_name', 'X', 'reason', 'Y',
  'starts_at', pg_temp.at(1, '20:45'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k)))$$, 'conflit de créneaux refusé', '22023');
select tests.throws($$select public.appointment_save(null, jsonb_build_object('visitor_last_name', 'X', 'reason', 'Y',
  'starts_at', pg_temp.at(2, '10:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k)))$$, 'hors disponibilités refusé', '22023');
select tests.throws($$select public.appointment_save(null, jsonb_build_object('visitor_last_name', 'X', 'reason', 'Y',
  'starts_at', pg_temp.at(2, '10:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k)), 'urgence')$$,
  'pas de dérogation sans calendar.override', '22023');
select tests.logout();

-- Transmission à la Sécurité
select tests.ok((select status = 'attendu' and visitor_last_name = 'Morel' and host_name = 'Mathéo FEUILLATE' and authorized_reason = 'Dépôt de dossier'
  from public.expected_visitors where appointment_id = (select a1 from k)), 'visiteur attendu transmis automatiquement à la Sécurité');
select tests.ok((select count(*) from public.notifications where user_id = (select secu from u) and category = 'securite') = 1, 'agents de sécurité notifiés');
select tests.ok((select count(*) from public.notifications where user_id = (select host from u) and category = 'calendrier') = 1, 'agent destinataire notifié');

-- Dérogation justifiée par un administrateur autorisé
select tests.login((select direction from u));
select tests.throws($$select public.appointment_save(null, jsonb_build_object('visitor_last_name', 'X', 'reason', 'Y',
  'starts_at', pg_temp.at(2, '10:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k)), '')$$, 'dérogation sans justification refusée', '22023');
update k set a2 = public.appointment_save(null, jsonb_build_object('visitor_last_name', 'Urgent', 'reason', 'Convocation',
  'starts_at', pg_temp.at(2, '10:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k)), 'Convocation du parquet');
select tests.logout();
select tests.ok((select override_reason = 'Convocation du parquet' from public.appointments where id = (select a2 from k)), 'dérogation enregistrée avec justification');
select tests.ok((select count(*) from public.audit_log where action = 'appointment_override') = 1, 'dérogation journalisée');

-- Déplacement puis annulation : mise à jour de l'espace Sécurité, traces conservées
select tests.login((select accueil from u));
select tests.throws($$select public.appointment_save((select a1 from k), jsonb_build_object('visitor_last_name', 'Morel', 'reason', 'Dépôt de dossier',
  'starts_at', pg_temp.at(1, '21:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k), 'expected_visitor', true), null, '')$$,
  'déplacer exige un motif', '22023');
select public.appointment_save((select a1 from k), jsonb_build_object('visitor_last_name', 'Morel', 'visitor_first_name', 'Lucas', 'reason', 'Dépôt de dossier',
  'starts_at', pg_temp.at(1, '21:00'), 'duration_minutes', 30, 'host_agent_id', (select host_agent from k), 'expected_visitor', true), null, 'Demande du visiteur');
select tests.logout();
select tests.ok((select expected_at = pg_temp.at(1, '21:00') from public.expected_visitors where appointment_id = (select a1 from k)), 'déplacement répercuté à la Sécurité');
select tests.login((select host from u));
select tests.ok((select count(*) from public.appointments) = 2, 'l''agent destinataire voit ses rendez-vous');
select tests.throws($$select public.appointment_set_status((select a1 from k), 'annule', '')$$, 'annulation sans motif refusée', '22023');
select public.appointment_set_status((select a1 from k), 'annule', 'Visiteur indisponible');
select tests.logout();
select tests.ok((select status from public.expected_visitors where appointment_id = (select a1 from k)) = 'annule', 'annulation répercutée (entrée conservée)');
select tests.ok((select count(*) from public.expected_visitor_history where expected_visitor_id = (select id from public.expected_visitors where appointment_id = (select a1 from k))) = 3,
  'historique Sécurité : création, déplacement, annulation');
select tests.ok((select count(*) from public.appointment_history where appointment_id = (select a1 from k)) = 3, 'historique du rendez-vous conservé');
select tests.throws($$delete from public.appointments where id = (select a1 from k)$$, 'un rendez-vous ne peut pas être supprimé', '42501');

-- Créneau libéré, congés
select tests.login((select host from u));
select tests.ok((select count(*) from public.availability_free_slots((select host_agent from k), (select mon from t))) >= 6, 'créneaux libres proposés');
select public.availability_exception_add((select host_agent from k), 'conge', pg_temp.at(1, '00:00'), pg_temp.at(2, '00:00'), 'Congé');
select tests.ok((select count(*) from public.availability_free_slots((select host_agent from k), (select mon from t))) = 0, 'congé : plus aucun créneau');
select tests.logout();

-- Confidentialité
select tests.login((select other from u));
select tests.ok((select count(*) from public.appointments) = 0, 'un agent sans permission ne voit pas les rendez-vous des autres');
select tests.ok((select count(*) from public.expected_visitors) = 0, '… ni les visiteurs attendus');
select tests.logout();
select tests.login((select secu from u));
select tests.ok((select count(*) from public.expected_visitors) = 1, 'la Sécurité voit les visiteurs attendus');
select tests.logout();
