-- §9 / §41 RH et contrats : modèle, circuit de lecture/signature, contre-signature, versions, avenants
create temp table u as select
  tests.create_user('RH', '100000000000000002') as rh,
  tests.create_user('Préfet', '100000000000000001') as prefet,
  tests.create_user('Agent', '400000000000000005') as agent,
  tests.create_user('Autre', '400000000000000006') as other;
grant select on u to authenticated;
select tests.approve((select rh from u), array['rh.read', 'rh.write', 'rh.contracts']);
select tests.approve((select prefet from u), array['rh.countersign']);
select tests.approve((select agent from u), array[]::text[]);
select tests.approve((select other from u), array[]::text[]);

select tests.ok((select fields ->> 'horaires' = '21H – 23H' and fields ->> 'exemplaires' = 'triple exemplaire'
  and (select count(*) from jsonb_object_keys(fields)) = 15 from public.contract_template_versions where version = 1),
  'modèle de la sauvegarde : 15 champs conservés à l''identique');

create temp table k(agent uuid, c uuid, v1 uuid, h1 text, v2 uuid, h2 text, av uuid); grant all on k to authenticated;
select tests.login((select rh from u));
insert into k(agent) select public.rh_agent_save(null, '{"last_name":"Kader","first_name":"Amine","discord_id":"400000000000000005"}', false, null);
update k set c = public.contract_create((select agent from k), jsonb_build_object('nom', 'Amine KADER', 'type', 'CDI',
  'poste', 'Agent service de la protection', 'taux', 3300, 'heures', 20, 'essai', 'deux semaines', 'service', 'SDLP',
  'discordId', '400000000000000005', 'horaires', '21H – 23H', 'priseFonctions', '2026-11-21'));
select tests.ok((select ref ~ '^CT-[A-Z0-9]{6}$' and status = 'brouillon' from public.contracts where id = (select c from k)), 'référence CT-XXXXXX, statut brouillon');
select tests.ok((select template -> 'fields' ->> 'representant' = 'Mathys Marquina' from public.contract_versions where contract_id = (select c from k)),
  'le contrat conserve l''instantané du modèle');
select tests.throws($$select public.contract_create((select agent from k), '{"nom":"X","type":"CDI","poste":"Y","pirate":"1"}')$$, 'champ inconnu refusé', '22023');
select public.contract_update_draft((select c from k), jsonb_build_object('nom', 'Amine KADER', 'type', 'CDI', 'poste', 'Agent service de la protection',
  'taux', 3300, 'heures', 20, 'essai', 'deux semaines', 'service', 'SDLP', 'discordId', '400000000000000005', 'horaires', '21H – 23H'));
select tests.logout();

-- Brouillon invisible de l'agent
select tests.login((select agent from u));
select tests.ok((select count(*) from public.contracts) = 0, 'un brouillon n''est pas visible de l''agent');
select tests.logout();

select tests.login((select rh from u));
select public.contract_send((select c from k));
select tests.logout();
update k set v1 = (select id from public.contract_versions where contract_id = (select c from k) and version = 1),
             h1 = (select content_hash from public.contract_versions where contract_id = (select c from k) and version = 1);
select tests.ok((select count(*) from public.notifications n join public.profiles p on p.id = n.user_id
  where p.id = (select agent from u) and n.category = 'contrats') = 1, 'l''agent est notifié dans son espace');
select tests.throws($$update public.contract_versions set data = '{}' where id = (select v1 from k)$$,
  'une version présentée est figée (même pour un superutilisateur)', '42501');

-- Refus de signature par un autre utilisateur
select tests.login((select other from u));
select tests.ok((select count(*) from public.contracts) = 0, 'un autre agent ne voit pas le contrat');
select tests.throws($$select public.contract_sign((select c from k), (select v1 from k), (select h1 from k))$$, 'signature refusée à un autre utilisateur', '42501');
select tests.logout();
select tests.login((select rh from u));
select tests.throws($$select public.contract_sign((select c from k), (select v1 from k), (select h1 from k))$$, 'même les RH ne peuvent pas signer à la place de l''agent', '42501');
-- Correction avant signature : nouvelle version
select tests.throws($$select public.contract_revise((select c from k), '{"nom":"Amine KADER","type":"CDI","poste":"Agent"}', '')$$, 'correction sans motif refusée', '22023');
select public.contract_revise((select c from k), jsonb_build_object('nom', 'Amine KADER', 'type', 'CDI', 'poste', 'Agent service de la protection',
  'taux', 3400, 'heures', 20, 'essai', 'deux semaines'), 'Taux corrigé');
select tests.logout();
update k set v2 = (select id from public.contract_versions where contract_id = (select c from k) and version = 2),
             h2 = (select content_hash from public.contract_versions where contract_id = (select c from k) and version = 2);
select tests.ok((select count(*) from public.contract_versions where contract_id = (select c from k)) = 2, 'versionnage : l''ancienne version est conservée');

select tests.login((select agent from u));
select tests.ok((select count(*) from public.contract_versions) = 2, 'l''agent consulte les versions qui lui ont été présentées');
select tests.throws($$select public.contract_sign((select c from k), (select v1 from k), (select h1 from k))$$,
  'signer une version périmée est refusé', '22023');
select tests.throws($$select public.contract_sign((select c from k), (select v2 from k), 'empreinte-fausse')$$,
  'signer avec une empreinte différente de la version présentée est refusé', '22023');
select public.contract_sign((select c from k), (select v2 from k), (select h2 from k));
select tests.ok((select status from public.contracts where id = (select c from k)) = 'signe_agent', 'signature de l''agent enregistrée');
select tests.throws($$select public.contract_countersign((select c from k), (select v2 from k), (select h2 from k))$$, 'l''agent ne peut pas contre-signer', '42501');
select tests.logout();

select tests.ok((select discord_id = '400000000000000005' and rp_name is not null and role = 'agent' and content_hash = (select h2 from k)
  and version_id = (select v2 from k) from public.contract_signatures where contract_id = (select c from k)),
  'la signature enregistre identifiant Discord, nom RP, date, document, version et rôle');
select tests.ok((select count(*) from public.notifications n where n.user_id = (select prefet from u) and n.category = 'contrats') = 1,
  'les contre-signataires habilités sont notifiés');

select tests.login((select prefet from u));
select public.contract_countersign((select c from k), (select v2 from k), (select h2 from k), 'Préfet de police');
select tests.logout();
select tests.ok((select status from public.contracts where id = (select c from k)) = 'signe', 'contre-signature : contrat finalisé');
select tests.ok((select pdf_status from public.contract_versions where id = (select v2 from k)) = 'pending', 'archivage du PDF final programmé');
select tests.throws($$update public.contract_signatures set rp_name = 'Faux' where contract_id = (select c from k)$$, 'une signature ne peut pas être modifiée', '42501');
select tests.throws($$delete from public.contracts where id = (select c from k)$$, 'un contrat ne peut pas être supprimé', '42501');

-- Contrat signé : correction uniquement par avenant
select tests.login((select rh from u));
select tests.throws($$select public.contract_revise((select c from k), '{"nom":"A","type":"CDI","poste":"B"}', 'x')$$, 'un contrat signé ne se corrige pas silencieusement', '22023');
select tests.throws($$select public.contract_cancel((select c from k), 'x')$$, 'un contrat signé ne s''annule pas', '22023');
update k set av = public.contract_create((select agent from k), '{"nom":"Amine KADER","type":"CDI","poste":"Responsable service de la protection","objet":"Promotion"}',
  'avenant', (select c from k), false);
select public.contract_send((select av from k));
select tests.logout();
select tests.ok((select parent_id = (select c from k) and kind = 'avenant' from public.contracts where id = (select av from k)), 'avenant rattaché au contrat d''origine');
select tests.ok((select status from public.contracts where id = (select c from k)) = 'signe', 'le contrat d''origine reste intact');
select tests.login((select agent from u));
select public.contract_sign((select av from k), (select id from public.contract_versions where contract_id = (select av from k)),
  (select content_hash from public.contract_versions where contract_id = (select av from k)));
select tests.ok((select status from public.contracts where id = (select av from k)) = 'signe', 'avenant sans contre-signature : signé directement');
select tests.logout();

-- Modèle versionné
select tests.login((select rh from u));
select tests.throws($$select public.contract_template_publish((select fields - 'lieu' from public.contract_template_versions where version = 1),
  (select articles from public.contract_template_versions where version = 1), 'test')$$, 'aucun champ existant du modèle ne peut être perdu', '22023');
select public.contract_template_publish((select fields || '{"horaires":"20H – 23H"}' from public.contract_template_versions where version = 1),
  (select articles from public.contract_template_versions where version = 1), 'Nouveaux horaires');
select tests.logout();
select tests.ok((select template -> 'fields' ->> 'horaires' from public.contract_versions where id = (select v2 from k)) = '21H – 23H',
  'un nouveau modèle ne modifie pas les contrats existants');

-- Fonctions serveur réservées
select tests.login((select rh from u));
select tests.throws($$select * from public.contract_pdf_pending(1)$$, 'la file PDF est réservée au serveur', '42501');
select tests.logout();
