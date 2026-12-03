-- Test des notifications Discord : l'image d'exemple (avis d'imposition, rappel,
-- retard) est jointe au message de test, et l'envoi est immédiat (le site
-- déclenche la file au lieu d'attendre la tâche planifiée).

-- Événements dont le message porte une image rendue par la fonction budget-docs.
create or replace function public.notification_test_image_kind(p_code text)
returns text language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_perm('discord.manage');
  if not exists (select 1 from public.notification_events where code = p_code) then
    raise exception 'Événement inconnu' using errcode = 'P0002';
  end if;
  return case p_code when 'bulletin_emis' then 'avis' when 'rappel_echeance' then 'rappel' when 'declaration_manquante' then 'retard' end;
end $$;

drop function if exists public.notification_event_test(text);
create or replace function public.notification_event_test(p_code text, p_attachment text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; v_vars jsonb := '{}'::jsonb; v text; v_extra jsonb := '{}'::jsonb;
begin
  perform private.require_perm('discord.manage');
  select * into e from public.notification_events where code = p_code;
  if e.code is null then raise exception 'Événement inconnu' using errcode = 'P0002'; end if;
  if private.is_document_event(p_code) then
    insert into public.budget_documents(ref, kind, data, is_test)
    values ('TEST-' || to_char(clock_timestamp() at time zone 'Europe/Paris', 'HH24MISS'),
      case p_code when 'budget_demande' then 'demande' when 'budget_decision' then 'decision' else 'etat_paye' end,
      jsonb_build_object('sample', true), true);
    return;
  end if;
  -- Seule une image d'exemple déposée par la fonction budget-docs peut être jointe.
  if p_attachment is not null then
    if p_attachment !~ ('^tests/notifications/' || p_code || '-[0-9]{10,16}\.png$') then
      raise exception 'Image de test invalide' using errcode = '22023';
    end if;
    v_extra := jsonb_build_object('attachment', jsonb_build_object('bucket', 'company-files', 'path', p_attachment, 'name', 'exemple-' || replace(p_code, '_', '-') || '.png'));
  end if;
  foreach v in array e.variables loop v_vars := v_vars || jsonb_build_object(v, '[' || v || ']'); end loop;
  insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload, mention_discord_id)
  values (p_code, 'test-' || p_code || '-' || extract(epoch from clock_timestamp())::text, 'person', 'Test : ' || e.label, '/',
    v_vars || jsonb_build_object('test', true) || v_extra, (select discord_id from public.profiles where id = auth.uid()));
end $$;

revoke all on function public.notification_test_image_kind(text), public.notification_event_test(text, text) from public, anon;
grant execute on function public.notification_test_image_kind(text), public.notification_event_test(text, text) to authenticated;
