-- Lecture de la carte d'identité à l'accueil : identité complète et photo du visiteur
create temp table u as select tests.create_user('Garde', '100000000000000081') as garde, tests.create_user('Autre', '100000000000000082') as other;
grant select on u to authenticated;
select tests.approve((select garde from u), array['security.visitors']);
select tests.approve((select other from u), array['calendar.read']);
create temp table k(v uuid); grant all on k to authenticated;

select tests.login((select garde from u));
insert into k(v) select (public.security_register_arrival(jsonb_build_object('last_name', 'FERRAULT', 'first_name', 'Maxence', 'birth_date', '2000-04-07',
  'sex', 'm', 'nationality', 'Français', 'height_cm', '185', 'id_number', 'nj0w 833ma', 'photo_path', '0b6f5c1e-7a1d-4c4b-9a59-1f2e3d4c5b6a.jpg',
  'reason', 'Rendez-vous au guichet')) ->> 'visit_id')::uuid;
select tests.ok((select sex = 'M' and nationality = 'Français' and height_cm = 185 and id_number = 'NJ0W833MA' and photo_path like '%.jpg'
  from public.visits_registry where id = (select v from k)), 'passage : identité de la carte enregistrée');
select tests.ok((select sex = 'M' and height_cm = 185 and id_number = 'NJ0W833MA' and photo_path is not null
  from public.visitors where id = (select visitor_id from public.visits_registry where id = (select v from k))), 'fiche visiteur : identité et photo');
select tests.throws($$select public.security_register_arrival('{"last_name":"X","reason":"R","sex":"Z"}')$$, 'sexe invalide', '22023');
select tests.throws($$select public.security_register_arrival('{"last_name":"X","reason":"R","height_cm":"999"}')$$, 'taille invalide', '22023');
select tests.throws($$select public.security_register_arrival('{"last_name":"X","reason":"R","photo_path":"../autre/fichier.jpg"}')$$, 'chemin de photo refusé', '22023');
select tests.ok((select count(*) from public.visits_registry) = 1, 'aucune entrée invalide enregistrée');
select tests.logout();
select tests.login((select other from u));
select tests.ok((select count(*) from public.visitors) = 0, 'un agent non habilité ne voit pas les fiches');
select tests.logout();
