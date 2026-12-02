-- =============================================================================
-- 0044 — Événements d'entreprise mentionnant un rôle : un seul message groupé.
--
-- * Mention « Personne concernée » : un message par entreprise, chaque
--   dirigeant est mentionné (comportement inchangé).
-- * Mention « Rôle Discord » : les entreprises concernées au même moment sont
--   regroupées dans UN message qui mentionne le rôle une seule fois
--   ({entreprise} devient la liste des entreprises, sans lien individuel).
-- Le dédoublonnage par entreprise est conservé (clés gardées dans le message).
-- =============================================================================
create or replace function private.enqueue_discord(p_event text, p_key text, p_company uuid, p_message text, p_link text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare e public.notification_events; v_name text := (select name from public.companies where id = p_company); g public.discord_outbox; v_list jsonb; v_text text;
begin
  select * into e from public.notification_events where code = p_event;
  if e.code is not null and not e.enabled then return; end if;
  if e.mention_mode is distinct from 'role' or p_company is null then
    insert into public.discord_outbox(event_type, idempotency_key, company_id, message, link, payload)
    values (p_event, p_key, p_company, p_message, p_link, jsonb_build_object('message', p_message, 'entreprise', v_name))
    on conflict (idempotency_key) do nothing;
    return;
  end if;
  -- Déjà annoncé (seul ou dans un groupe) : rien à faire.
  if exists (select 1 from public.discord_outbox where idempotency_key = p_key or payload -> 'keys' ? p_key) then return; end if;
  select * into g from public.discord_outbox o
  where o.event_type = p_event and o.target = 'role' and o.status = 'pending' and o.payload ? 'entreprises'
    and o.message = p_message and o.created_at > now() - interval '10 minutes'
  order by o.created_at desc limit 1 for update skip locked;
  if g.id is null then
    insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload)
    values (p_event, 'grp-' || p_key, 'role', p_message, null,
      jsonb_build_object('message', p_message, 'entreprise', v_name, 'entreprises', jsonb_build_array(v_name), 'keys', jsonb_build_array(p_key), 'nombre', 1));
    return;
  end if;
  v_list := (g.payload -> 'entreprises') || to_jsonb(v_name);
  select case when jsonb_array_length(v_list) <= 25 then string_agg(x, ', ')
    else string_agg(x, ', ') filter (where n <= 25) || ' et ' || (jsonb_array_length(v_list) - 25) || ' autres' end
    into v_text from jsonb_array_elements_text(v_list) with ordinality t(x, n);
  update public.discord_outbox set payload = payload || jsonb_build_object('entreprises', v_list, 'entreprise', v_text,
    'keys', (payload -> 'keys') || to_jsonb(p_key), 'nombre', jsonb_array_length(v_list))
  where id = g.id;
end $$;
