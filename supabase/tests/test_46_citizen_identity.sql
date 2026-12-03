-- Espace citoyen : finalisation du compte par la carte d'identité
create temp table u as select tests.create_user('Citoyen Net', '500000000000000091') as a, tests.create_user('Citoyen Flou', '500000000000000092') as b,
  tests.create_user('Usurpateur', '500000000000000093') as c, tests.create_user('Controleur', '100000000000000091') as boss;
grant select on u to authenticated;
select tests.approve((select boss from u), array['citizens.identities']);
insert into storage.buckets(id, name, public) values ('citizen-ids', 'citizen-ids', false) on conflict do nothing;
insert into storage.objects(bucket_id, name) select 'citizen-ids', x::text || '/11111111-1111-1111-1111-111111111111.png' from unnest(array[(select a from u), (select b from u), (select c from u)]) x;
create temp table f as select '{"last_name":"DUPONT","first_name":"Marie, Louise","birth_date":"1995-03-12","sex":"F","nationality":"Française","height_cm":"168","id_number":"AB12CD34"}'::jsonb as v;
grant select on f to authenticated;

-- Lecture nette et non retouchée : finalisé tout de suite
select tests.login((select a from u));
select tests.throws($$select public.citizen_identity_submit((select v from f), (select v from f), '{}', 'autre/11111111-1111-1111-1111-111111111111.png')$$, 'capture d''un autre compte refusée', 'P0002');
select tests.ok(public.citizen_identity_submit((select v from f), (select v from f), '{}', (select a from u)::text || '/11111111-1111-1111-1111-111111111111.png') = 'verifie', 'lecture nette : identité vérifiée automatiquement');
select tests.throws($$select public.citizen_identity_submit((select v from f), (select v from f), '{}', (select a from u)::text || '/11111111-1111-1111-1111-111111111111.png')$$, 'nouvel envoi impossible une fois vérifié', '22023');
select tests.ok((select count(*) from public.citizen_identities) = 1, 'le citoyen voit sa propre identité');
select tests.ok((select count(*) from public.citizen_identities_list()) = 0, 'liste vide sans la permission');
select tests.logout();
select tests.ok((select rp_name = 'Marie DUPONT' and access_kind = 'citoyen' and status = 'pending' from public.profiles where id = (select a from u)),
  'profil complété, toujours sans accès agent');

-- Champ corrigé à la main : vérification par un agent
select tests.login((select b from u));
select tests.ok(public.citizen_identity_submit((select v || '{"id_number":"ZZ998877","last_name":"MARTIN"}' from f), (select v || '{"id_number":"ZZ998877","last_name":"MARTN"}' from f),
  array['birth_date'], (select b from u)::text || '/11111111-1111-1111-1111-111111111111.png') = 'a_verifier', 'champ corrigé ou douteux : à vérifier');
select tests.ok((select count(*) from public.citizen_identities) = 1, 'un citoyen ne voit pas les autres identités');
select tests.logout();
select tests.ok((select review_reasons @> array['Corrigé à la main : last_name', 'Lecture incertaine : birth_date'] from public.citizen_identities where profile_id = (select b from u)), 'motifs du contrôle enregistrés');
select tests.ok(exists (select 1 from public.notifications where user_id = (select boss from u) and title like 'Identité citoyenne à vérifier%'), 'agents habilités prévenus');

-- Numéro déjà utilisé par un autre compte : contrôle manuel
select tests.login((select c from u));
select tests.ok(public.citizen_identity_submit((select v from f), (select v from f), '{}', (select c from u)::text || '/11111111-1111-1111-1111-111111111111.png') = 'a_verifier',
  'numéro de document déjà utilisé : à vérifier');
select tests.logout();

select tests.login((select boss from u));
select tests.ok((select count(*) from public.citizen_identities_list() where status = 'a_verifier') = 2, 'liste des identités à vérifier');
select tests.throws($$select public.citizen_identity_decide((select c from u), 'verifier')$$, 'impossible de valider un numéro déjà vérifié ailleurs', '22023');
select tests.throws($$select public.citizen_identity_decide((select c from u), 'refuser')$$, 'refus sans motif', '22023');
select public.citizen_identity_decide((select c from u), 'refuser', 'Carte d''un autre citoyen');
select public.citizen_identity_decide((select b from u), 'verifier');
select tests.logout();
select tests.ok((select status from public.citizen_identities where profile_id = (select b from u)) = 'verifie', 'identité validée par un agent');
select tests.ok(exists (select 1 from public.notifications where user_id = (select b from u) and title like 'Identité vérifiée%'), 'citoyen prévenu');

-- Après un refus, le citoyen peut renvoyer une carte
select tests.login((select c from u));
select tests.ok(public.citizen_identity_submit((select v || '{"id_number":"QQ554433","last_name":"DURAND"}' from f), (select v || '{"id_number":"QQ554433","last_name":"DURAND"}' from f),
  '{}', (select c from u)::text || '/11111111-1111-1111-1111-111111111111.png') = 'verifie', 'nouvel envoi après refus');
select tests.logout();
select tests.login((select boss from u));
select public.citizen_identity_decide((select c from u), 'retirer', 'Fraude');
select tests.logout();
select tests.ok((select status from public.citizen_identities where profile_id = (select c from u)) = 'refuse', 'vérification retirée');
