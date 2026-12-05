-- Contrôles fiscaux : avis de contrôle, convocation et conclusion en image, ouverture sans notification possible.
create temp table u as select tests.create_user('Contrôleur notif', '100000000000000601') as dir;
grant select on u to authenticated;
select tests.approve((select dir from u), array['finance.controls']);
insert into public.companies(code, name, activity) values ('ENT-CTRL60A', 'Garage Notif', 'Garage'), ('ENT-CTRL60B', 'Garage Discret', 'Garage');
create temp table k(ct uuid, ct2 uuid, co uuid, co2 uuid);
insert into k(co, co2) select (select id from public.companies where code = 'ENT-CTRL60A'), (select id from public.companies where code = 'ENT-CTRL60B');
grant all on k to authenticated;
update public.notification_events set enabled = true, mention_mode = 'destinataire' where code in ('controle_ouvert', 'controle_convocation', 'controle_clos');

select tests.login((select dir from u));
update k set ct = public.tax_control_open((select co from k), 'ciblage', 'Écart', 'S45 à S47');
update k set ct2 = public.tax_control_open((select co2 from k), 'ciblage', 'Discret', null, false);
select tests.logout();

select tests.ok((select count(*) = 1 from public.company_notices where company_id = (select co from k) and kind = 'controle' and data ->> 'stage' = 'ouverture'
  and data ->> 'reason' = 'Écart' and data ->> 'periods' = 'S45 à S47'), 'ouverture notifiée : avis de contrôle en image');
select tests.ok((select count(*) = 0 from public.company_notices where company_id = (select co2 from k)), 'ouverture sans notification : aucune image');
select tests.ok((select count(*) = 0 from public.notifications where dedupe_key like 'ctrl-open-' || (select ct2 from k) || '%'), 'ouverture sans notification : rien sur le site');
select tests.ok((select count(*) = 1 from public.control_notices_pending(10) where company_id = (select co from k)), 'l''image du contrôle est à produire');
select tests.ok((select count(*) = 0 from public.company_notices_pending(50) where kind = 'controle'), 'les rappels ne prennent pas les contrôles');

-- Image produite : message Discord avec la pièce jointe.
select public.company_notice_result((select id from public.company_notices where company_id = (select co from k)), (select co from k)::text || '/controles/x.png', null);
select tests.ok((select count(*) = 1 from public.discord_outbox where idempotency_key = 'ctrl-open-' || (select ct from k) and event_type = 'controle_ouvert'
  and payload -> 'attachment' ->> 'path' like '%/controles/x.png' and link like '%onglet=controles'), 'message Discord avec l''avis de contrôle');

select tests.login((select dir from u));
select public.tax_control_convoke((select ct2 from k), now() + interval '1 day', 'Bureau 3', null);
select public.tax_control_close((select ct from k), 'redressement', 'CA minoré', 25000);
select tests.ok(public.tax_control_draw(1, 0, false) >= 0, 'tirage au sort sans notification');
select tests.logout();

select tests.ok((select count(*) = 1 from public.company_notices where company_id = (select co2 from k) and data ->> 'stage' = 'convocation' and data ->> 'convocationPlace' = 'Bureau 3'),
  'convocation notifiée même après une ouverture discrète');
select tests.ok((select count(*) = 1 from public.company_notices where company_id = (select co from k) and data ->> 'stage' = 'cloture'
  and data ->> 'conclusion' = 'redressement' and (data ->> 'adjustment')::bigint = 25000 and data ->> 'findings' = 'CA minoré'), 'conclusion en image avec le redressement');
select tests.ok((select count(*) = 0 from public.company_notices n join public.tax_controls t on n.outbox_key = 'ctrl-open-' || t.id
  where t.origin = 'tirage'), 'tirage discret : aucun avis');

-- Mention de rôle : message texte seul, sans image.
update public.notification_events set mention_mode = 'role', role_id = '123456789012345678' where code = 'controle_convocation';
select tests.login((select dir from u));
select public.tax_control_convoke((select ct2 from k), now() + interval '2 days', null, null);
select tests.logout();
select tests.ok((select count(*) = 1 from public.company_notices where company_id = (select co2 from k)), 'mention de rôle : pas d''image');
