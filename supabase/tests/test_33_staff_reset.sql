-- Retrait des effectifs avec nouvelle demande d'accès
create function tests.agent_of(p_discord text) returns public.agents language sql security definer set search_path = '' as $$ select * from public.agents where discord_id = p_discord $$;
grant execute on function tests.agent_of(text) to authenticated;
create temp table u as select tests.create_user('Admin', '100000000000000071') as admin, tests.create_user('Agent', '100000000000000072') as agent,
  tests.create_user('Autre', '100000000000000073') as other;
grant select on u to authenticated;
select tests.approve((select admin from u), array['admin.users', 'admin.permissions', 'rh.write', 'rh.read']);
select tests.approve((select other from u), array['rh.read']);

-- Demande puis approbation : fiche RH créée
select tests.login((select agent from u));
select public.request_access('Paul', 'Martin', 'prefecture', null, null);
select tests.logout();
select tests.login((select admin from u));
select public.admin_set_account_status((select agent from u), 'approved', null);
select tests.ok((tests.agent_of('100000000000000072')).id is not null, 'fiche RH créée à l''approbation');
select public.admin_set_permission((select agent from u), 'rh.read', true, null);
select tests.logout();

-- Contrôles d'accès
select tests.login((select other from u));
select tests.throws($$select public.admin_reset_access((select agent from u), 'test')$$, 'réservé à admin.users', '42501');
select tests.logout();
select tests.login((select admin from u));
select tests.throws($$select public.admin_reset_access((select agent from u), ' ')$$, 'motif obligatoire', '22023');
select tests.throws($$select public.admin_reset_access((select admin from u), 'moi')$$, 'pas son propre compte', '42501');

-- Retrait : fiche sans historique supprimée, compte remis à zéro
select tests.ok(public.admin_reset_access((select agent from u), 'Erreur de recrutement') = 'supprimee', 'fiche sans historique supprimée');
select tests.ok((select status = 'pending' and requested_at is null and first_name is null and access_kind is null and grade_id is null and rp_name is null and approved_at is null
  from public.profiles where id = (select agent from u)), 'compte en attente, demande vierge');
select tests.ok(not exists (select 1 from public.user_permissions where user_id = (select agent from u)), 'permissions retirées');
select tests.ok((tests.agent_of('100000000000000072')).id is null, 'plus dans les effectifs');
select tests.ok(exists (select 1 from public.access_events where user_id = (select agent from u) and to_status = 'pending' and (details->>'retrait_effectifs')::boolean), 'historique des accès');
select tests.logout();

-- La personne n'est pas bloquée : elle refait une demande, qui notifie à nouveau
select tests.login((select agent from u));
select tests.ok(not private.is_approved(), 'plus d''accès');
select public.request_access('Paul', 'Martin', 'prefecture', null, 'Retour');
select tests.logout();
select tests.ok((select count(*) from public.notifications where user_id = (select admin from u) and title like 'Demande d''accès Préfecture : Paul MARTIN%') >= 1, 'nouvelle demande notifiée');
select tests.login((select admin from u));
select public.admin_set_account_status((select agent from u), 'approved', null);
select tests.ok((tests.agent_of('100000000000000072')).removed_at is null, 'réapprouvé : de retour dans les effectifs');

-- Fiche avec historique : retirée (conservée), puis rétablie à la réapprobation
select tests.logout();
insert into public.contracts(ref, agent_id) select 'CT-TEST-33', id from public.agents where discord_id = '100000000000000072';
select tests.login((select admin from u));
select tests.ok(public.admin_reset_access((select agent from u), 'Départ') = 'retiree', 'fiche avec historique conservée');
select tests.ok((select removed_at is not null and not access_granted from (select (tests.agent_of('100000000000000072')).*) x), 'fiche retirée des effectifs, accès non autorisé');
select tests.ok((select status from public.profiles where id = (select agent from u)) = 'pending', 'compte en attente (pas révoqué)');
select tests.logout();
select tests.login((select agent from u));
select public.request_access('Paul', 'Martin', 'prefecture', null, null);
select tests.logout();
select tests.login((select admin from u));
select public.admin_set_account_status((select agent from u), 'approved', null);
select tests.ok((select removed_at is null and departure_date is null and access_granted from (select (tests.agent_of('100000000000000072')).*) x), 'fiche rétablie à la réapprobation');
select tests.ok((select count(*) from public.agents where discord_id = '100000000000000072') = 1, 'pas de doublon de fiche');
select tests.logout();
