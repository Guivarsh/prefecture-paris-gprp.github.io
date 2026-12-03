-- Avis d'imposition en image : Discord une seule fois, image refaite quand le bulletin est payé
create temp table k(c uuid, a uuid); grant all on k to authenticated, service_role;
insert into public.companies(name) values ('Taxi Test') returning id \gset
insert into k(c) values (:'id');
insert into public.tax_declarations(ref, company_id, period, ca, charges, masse, resultat, impot_brut, impot, cotisations_brutes, cotisations, total, detail, declarant_name, deadline, status)
values ('DF-T1', (select c from k), '2026-S47', 1000, 0, 0, 1000, 100, 100, 0, 0, 100, '{"is":[],"cot":[]}', 'Jean TEST', now(), 'validated');
insert into public.tax_assessments(ref, company_id, declaration_id, amount, due_at, snapshot)
select 'BI-T1', (select c from k), id, 100, now() + interval '2 days', jsonb_build_object('company', jsonb_build_object('name', 'Taxi Test'), 'declaration', jsonb_build_object('period', '2026-S47'))
from public.tax_declarations where ref = 'DF-T1';
update k set a = (select id from public.tax_assessments where ref = 'BI-T1');
update public.notification_events set enabled = true where code = 'bulletin_emis';

select tests.ok((select image_status = 'pending' and not discord_sent from public.tax_assessments where id = (select a from k)), 'nouvel avis : image à produire');
set role service_role;
select tests.ok((select count(*) from public.assessment_images_pending(5)) = 1, 'avis remis à l''Edge Function');
select public.assessment_image_result((select a from k), 'x/avis/BI-T1-a_payer.png', null);
reset role;
select tests.ok((select count(*) from public.discord_outbox where idempotency_key = 'assessment-' || (select a from k)
  and payload -> 'attachment' ->> 'path' = 'x/avis/BI-T1-a_payer.png' and message like '%à régler au plus tard le dimanche % à 23h59 (heure de Paris).') = 1, 'Discord : avis en image joint');
update public.tax_assessments set status = 'payee', paid_at = now() where id = (select a from k);
select tests.ok((select image_status = 'pending' and image_attempts = 0 from public.tax_assessments where id = (select a from k)), 'payé : image refaite avec le tampon PAYÉ');
set role service_role;
select public.assessment_image_result((select a from k), 'x/avis/BI-T1-payee.png', null);
reset role;
select tests.ok((select image_path = 'x/avis/BI-T1-payee.png' from public.tax_assessments where id = (select a from k))
  and (select count(*) from public.discord_outbox where event_type = 'bulletin_emis') = 1, 'pas de second message Discord');
select tests.throws($$update public.tax_assessments set amount = 1 where id = (select a from k)$$, 'le bulletin reste immuable', '42501');

-- Échecs répétés : le message part sans image
insert into public.tax_declarations(ref, company_id, period, ca, charges, masse, resultat, impot_brut, impot, cotisations_brutes, cotisations, total, detail, declarant_name, deadline, status)
values ('DF-T2', (select c from k), '2026-S48', 1000, 0, 0, 1000, 100, 100, 0, 0, 100, '{"is":[],"cot":[]}', 'Jean TEST', now(), 'validated');
insert into public.tax_assessments(ref, company_id, declaration_id, amount, due_at, snapshot)
select 'BI-T2', (select c from k), id, 100, now(), '{}' from public.tax_declarations where ref = 'DF-T2';
set role service_role;
select public.assessment_images_pending(5); select public.assessment_image_result(id, null, 'boom') from public.tax_assessments where ref = 'BI-T2';
select public.assessment_images_pending(5); select public.assessment_image_result(id, null, 'boom') from public.tax_assessments where ref = 'BI-T2';
reset role;
select tests.ok((select count(*) from public.discord_outbox where event_type = 'bulletin_emis') = 1, 'pas d''envoi après 2 échecs');
set role service_role;
select public.assessment_images_pending(5); select public.assessment_image_result(id, null, 'boom') from public.tax_assessments where ref = 'BI-T2';
reset role;
select tests.ok((select count(*) from public.discord_outbox where event_type = 'bulletin_emis' and not payload ? 'attachment') = 1, 'après 3 échecs : envoi sans image');

-- Échéance : dimanche 23h59 (heure de Paris) de la semaine d'émission
select tests.ok(private.assessment_due('2026-12-02 10:00+01') = '2026-12-06 23:59:59+01'
  and private.assessment_due('2026-12-06 23:30+01') = '2026-12-06 23:59:59+01'
  and private.assessment_due('2026-12-07 00:10+01') = '2026-12-13 23:59:59+01', 'échéance : dimanche 23h59 de la semaine d''émission');
select tests.ok((select bool_and(due_at = private.assessment_due(issued_at)) from public.tax_assessments where ref in ('BI-T1', 'BI-T2')),
  'le délai saisi à l''émission est remplacé par le dimanche de la semaine');
