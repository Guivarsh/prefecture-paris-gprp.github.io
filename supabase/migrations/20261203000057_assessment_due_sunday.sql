-- Avis d'imposition : à régler au plus tard le dimanche (23h59, heure de Paris)
-- de la semaine où il a été émis, au lieu d'un délai en jours après l'émission.

create or replace function private.assessment_due(p_at timestamptz)
returns timestamptz language sql immutable set search_path = '' as $$
  select (date_trunc('week', p_at at time zone 'Europe/Paris') + interval '7 days' - interval '1 second') at time zone 'Europe/Paris'
$$;

create or replace function private.assessment_due_flag()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('app.import', true) = 'on' then return new; end if;
  -- Nouvelle version qui reprend l'échéance du bulletin remplacé (dispense de majoration) : inchangée.
  if new.supersedes_id is not null and new.due_at = (select a.due_at from public.tax_assessments a where a.id = new.supersedes_id) then return new; end if;
  new.due_at := private.assessment_due(coalesce(new.issued_at, now()));
  return new;
end $$;
drop trigger if exists tax_assessments_due on public.tax_assessments;
create trigger tax_assessments_due before insert on public.tax_assessments
  for each row execute function private.assessment_due_flag();

-- Message Discord de l'avis : « au plus tard le dimanche 06/12/2026 à 23h59 ».
create or replace function private.assessment_discord(p_id uuid, p_path text)
returns void language plpgsql security definer set search_path = '' as $$
declare a public.tax_assessments; e public.notification_events; v_name text; v_period text; v_msg text; v_local timestamp;
begin
  select * into a from public.tax_assessments where id = p_id for update;
  if a.id is null or a.discord_sent then return; end if;
  update public.tax_assessments set discord_sent = true where id = a.id;
  select * into e from public.notification_events where code = 'bulletin_emis';
  if e.code is not null and not e.enabled then return; end if;
  v_name := coalesce(a.snapshot -> 'company' ->> 'name', (select name from public.companies where id = a.company_id));
  v_period := a.snapshot -> 'declaration' ->> 'period';
  v_local := a.due_at at time zone 'Europe/Paris';
  v_msg := case when a.status = 'payee' or a.amount <= 0
    then 'Votre avis d''imposition ' || coalesce(v_period, '') || ' est disponible : rien à régler.'
    else 'Votre avis d''imposition ' || coalesce(v_period, '') || ' est disponible : à régler au plus tard le '
      || (array['dimanche', 'lundi', 'mardi', 'mercredi', 'jeudi', 'vendredi', 'samedi'])[extract(dow from v_local)::int + 1]
      || ' ' || to_char(v_local, 'DD/MM/YYYY') || ' à ' || to_char(v_local, 'HH24"h"MI') || ' (heure de Paris).' end;
  insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
  values ('bulletin_emis', 'assessment-' || a.id, a.company_id, v_msg, '/entreprise/' || a.company_id || '?onglet=bulletins',
    jsonb_build_object('message', v_msg, 'entreprise', v_name, 'montant', private.euro(a.amount), 'ref', a.ref)
      || case when p_path is not null and coalesce(e.attach_document, true)
           then jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_path, 'name', a.ref || '.png')) else '{}'::jsonb end)
  on conflict (idempotency_key) do nothing;
end $$;
