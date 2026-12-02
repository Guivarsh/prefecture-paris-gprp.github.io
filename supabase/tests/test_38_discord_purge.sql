-- Vider la file d'envoi Discord
create temp table u as select tests.create_user('Admin Discord', '100000000000000001') as adm, tests.create_user('Agent', '100000000000000002') as ag;
grant select on u to authenticated;
select tests.approve((select adm from u), array['discord.manage']);
select tests.approve((select ag from u), array[]::text[]);
insert into public.discord_outbox(event_type, idempotency_key, target, message, status) values
  ('rappel_echeance', 'k1', 'channel', 'a', 'pending'), ('rappel_echeance', 'k2', 'channel', 'b', 'failed'),
  ('periode_ouverte', 'k3', 'channel', 'c', 'pending'), ('periode_ouverte', 'k4', 'channel', 'd', 'dead'),
  ('periode_ouverte', 'k5', 'channel', 'e', 'sent');
select tests.login((select ag from u));
select tests.throws($$select public.discord_outbox_purge(null, true, 'x')$$, 'réservé à discord.manage', '42501');
select tests.logout();
select tests.login((select adm from u));
select tests.throws($$select public.discord_outbox_purge(null, true, '')$$, 'motif obligatoire', '22023');
select tests.ok(public.discord_outbox_purge('rappel_echeance', true, 'Tests') = 2, 'purge d''un seul type d''événement');
select tests.ok(public.discord_outbox_purge(null, false, 'Tests') = 1, 'purge sans les abandonnés');
select tests.ok(public.discord_outbox_purge(null, true, 'Tests') = 1, 'purge des abandonnés');
select tests.logout();
select tests.ok((select count(*) from public.discord_outbox) = 1 and (select status from public.discord_outbox) = 'sent', 'les messages envoyés sont conservés');
