-- =============================================================================
-- 0043 — Vider la file d'envoi Discord (discord.manage).
-- Supprime les messages non envoyés (en attente, en échec, abandonnés),
-- éventuellement d'un seul type d'événement. Les messages envoyés restent.
-- =============================================================================
create or replace function public.discord_outbox_purge(p_event_type text default null, p_include_dead boolean default true, p_reason text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  perform private.require_perm('discord.manage');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  delete from public.discord_outbox
  where (status in ('pending', 'failed', 'sending') or (coalesce(p_include_dead, true) and status = 'dead'))
    and (p_event_type is null or event_type = p_event_type);
  get diagnostics n = row_count;
  perform private.audit('discord_outbox_purge', 'discord_outbox', coalesce(p_event_type, 'tous'), null,
    jsonb_build_object('supprimes', n, 'abandonnes', coalesce(p_include_dead, true)), 'discord', p_reason);
  return n;
end $$;
grant execute on function public.discord_outbox_purge(text, boolean, text) to authenticated;
