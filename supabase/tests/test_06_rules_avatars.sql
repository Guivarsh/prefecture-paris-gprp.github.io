-- Règles fiscales éditables dans le site, simulateur, photo de profil
select tests.ok((select public and file_size_limit = 2097152 from storage.buckets where id = 'avatars'), 'bucket des photos de profil (2 Mo max)');
create temp table u as select
  tests.create_user('Fisc', '100000000000000002') as fisc,
  tests.create_user('Agent', '100000000000000003') as agent,
  tests.create_user('Autre', '100000000000000004') as other;
grant select on u to authenticated;
select tests.approve((select fisc from u), array['finance.rules', 'finance.read', 'finance.declarations']);
select tests.approve((select agent from u), array['rh.read']);
select tests.approve((select other from u), array[]::text[]);

select tests.ok((select count(*) from public.tax_rule_versions) = 1
  and (select (params -> 'baremeIS' -> 1 ->> 'taux')::int = 17 and (params ->> 'majoration')::int = 10 from public.tax_rule_versions),
  'les règles de la sauvegarde sont disponibles sans import de fichier');

select tests.login((select fisc from u));
create temp table r as select params from public.tax_rule_versions where version = 1;
-- Simulation avec les règles en vigueur : identique au moteur réel
select tests.ok((public.tax_rules_simulate((select params from r), 500000, 100000, '[{"nom":"A","salaire":60000}]') ->> 'resultat')::int = 340000,
  'le simulateur calcule le résultat');
select tests.ok((public.tax_rules_simulate((select params from r), 500000, 100000, '[]', 1, true) ->> 'majoration')::int > 0,
  'le simulateur applique majoration et exonération');
select tests.throws($$select public.tax_rules_simulate((select params || '{"baremeIS":[{"taux":10,"jusqua":100},{"taux":20,"jusqua":50},{"taux":30,"jusqua":null}]}' from r), 1, 0, '[]')$$,
  'seuils non croissants refusés par le serveur', '22023');
select tests.throws($$select public.tax_rules_publish('{"majoration": 150}', 'test')$$, 'pourcentage hors bornes refusé', '22023');
select tests.throws($$select public.tax_rules_publish('{"baremeCot":[{"taux":10,"jusqua":1000}]}', 'test')$$, 'dernière tranche bornée refusée', '22023');
select tests.throws($$select public.tax_rules_publish('{"majoration": 12}', '')$$, 'motif obligatoire', '22023');
select tests.throws($$select public.tax_rules_publish('{"majoration": 10}', 'rien')$$, 'publication sans changement refusée', '22023');
select public.tax_rules_publish('{"majoration": 12}', 'Décision du préfet');
select tests.logout();
select tests.ok((select (params ->> 'majoration')::int = 12 and params ? 'baremeIS' and version = 2 from public.tax_rule_versions order by version desc limit 1),
  'nouvelle version publiée depuis le site (paramètres non modifiés conservés)');
select tests.ok((select (params ->> 'majoration')::int from public.tax_rule_versions where version = 1) = 10, 'la version précédente est conservée intacte');

select tests.login((select agent from u));
select tests.throws($$select public.tax_rules_publish('{"majoration": 1}', 'x')$$, 'publication refusée sans finance.rules', '42501');
select tests.throws($$select public.tax_rules_simulate((select params from public.tax_rule_versions limit 1), 1, 0, '[]')$$, 'simulation refusée sans permission financière', '42501');

-- Photo de profil
insert into storage.objects(bucket_id, name) values ('avatars', auth.uid()::text || '/photo-1.webp');
select public.set_my_photo(auth.uid()::text || '/photo-1.webp');
select tests.ok((select photo_path from public.profiles where id = auth.uid()) like '%/photo-1.webp', 'chacun peut définir sa photo');
select tests.throws($$insert into storage.objects(bucket_id, name) values ('avatars', (select other from u)::text || '/x.webp')$$,
  'impossible de déposer une photo dans le dossier d''un autre', '42501');
select tests.throws($$select public.set_my_photo((select other from u)::text || '/x.webp')$$, 'impossible d''utiliser la photo d''un autre', '42501');
select public.set_my_photo(null);
select tests.ok((select photo_path is null from public.profiles where id = auth.uid()), 'la photo peut être retirée');
select tests.logout();
update public.profiles set status = 'suspended' where id = (select other from u);
select tests.login((select other from u));
select tests.throws($$select public.set_my_photo(null)$$, 'un compte suspendu ne peut pas modifier sa photo', '42501');
select tests.logout();
