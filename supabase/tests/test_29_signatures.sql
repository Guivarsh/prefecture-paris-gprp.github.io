-- Signatures
create temp table u as select tests.create_user('Admin', '100000000000000131') as adm, tests.create_user('Agent', '100000000000000132') as agent,
  tests.create_user('Attente', '100000000000000133') as pending;
grant select on u to authenticated;
select tests.approve((select adm from u), array['admin.settings']);
select tests.approve((select agent from u), array[]::text[]);
select tests.login((select adm from u));
select public.signature_settings_save('{"titre":"Préfecture de Police","lignes":["Préfecture de la région Île-de-France"],"couleur":"#1f3a8a","domaine":"gouvgprp.fr","afficherEmail":true,"logoHaut":null}');
select tests.throws($$select public.signature_settings_save('{"script":"x"}')$$, 'réglage inconnu refusé', '22023');
select tests.throws($$select public.signature_settings_save('{"couleur":"rouge"}')$$, 'couleur invalide', '22023');
select tests.throws($$select public.signature_settings_save('{"logoHaut":"../x.png"}')$$, 'logo invalide', '22023');
select tests.throws($$select public.signature_settings_save('{"lignes":["a","b","c","d","e"]}')$$, 'trop de lignes', '22023');
select tests.logout();
select tests.login((select agent from u));
select tests.ok(public.signature_settings() ->> 'domaine' = 'gouvgprp.fr', 'réglages lisibles par un agent');
select tests.throws($$select public.signature_settings_save('{}')$$, 'modification réservée', '42501');
select tests.logout();
select tests.login((select pending from u));
select tests.throws($$select public.signature_settings()$$, 'compte non validé refusé', '42501');
select tests.logout();
select tests.login((select adm from u));
select public.signature_settings_save('{"carteEntete":"PRÉFECTURE DE POLICE · GRAND PARIS","carteTitre":"CARTE PROFESSIONNELLE","cartePied1":"Carte strictement personnelle."}');
select tests.ok(public.signature_settings() ->> 'carteTitre' = 'CARTE PROFESSIONNELLE', 'textes de la carte professionnelle enregistrés');
select tests.logout();
