-- =============================================================================
-- 0003 — Stockage privé, traitement de la file Discord, génération des PDF.
-- Les Edge Functions s'exécutent avec la clé service_role (secret serveur) et
-- n'appellent que les fonctions ci-dessous, réservées à ce rôle.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Stockage privé : company-files/<company_id>/...
-- Lecture par URL signée uniquement pour qui peut lire l'entreprise.
-- Écriture réservée aux fonctions serveur (service_role).
-- -----------------------------------------------------------------------------
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('company-files', 'company-files', false, 10485760, array['application/pdf', 'image/png', 'image/jpeg'])
on conflict (id) do update set public = false;

create or replace function private.safe_uuid(p text)
returns uuid language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

create policy company_files_read on storage.objects for select to authenticated
  using (bucket_id = 'company-files'
         and private.can_read_company(private.safe_uuid((storage.foldername(name))[1])));

-- Aucune politique INSERT/UPDATE/DELETE pour authenticated : refus par défaut.

-- -----------------------------------------------------------------------------
-- File Discord : paramètres (identifiant du serveur et du salon, activés).
-- Valeur stockée dans settings_versions (clé « discord »), sans secret.
-- -----------------------------------------------------------------------------
create or replace function private.validate_discord_setting()
returns trigger language plpgsql as $$
begin
  if new.key = 'discord' then
    if not (new.value ? 'guild_id' and new.value ? 'channel_id') then
      raise exception 'Paramètres Discord incomplets (guild_id, channel_id)' using errcode = '22023';
    end if;
    if (new.value ->> 'guild_id') !~ '^[0-9]{5,25}$' or (new.value ->> 'channel_id') !~ '^[0-9]{5,25}$' then
      raise exception 'Identifiants Discord invalides' using errcode = '22023';
    end if;
    if new.value::text ~* '(token|secret|bot )' then
      raise exception 'Aucun secret ne doit être stocké dans les paramètres' using errcode = '22023';
    end if;
  end if;
  return new;
end $$;
create trigger settings_discord_validate before insert on public.settings_versions
  for each row execute function private.validate_discord_setting();

-- Réservation d'un lot de messages à envoyer (verrou pour éviter les doublons
-- si deux exécutions se chevauchent ; un verrou de plus de 5 min est repris).
create or replace function public.discord_outbox_claim(p_limit int default 20)
returns table (id uuid, event_type text, company_id uuid, message text, link text, attempts int,
               recipient_discord_id text, company_name text)
language plpgsql security definer
set search_path = '' as $$
begin
  return query
  with due as (
    select o.id from public.discord_outbox o
    where (o.status in ('pending', 'failed') and o.next_attempt_at <= now())
       or (o.status = 'sending' and o.locked_at < now() - interval '5 minutes')
    order by o.created_at
    limit p_limit
    for update skip locked
  ), upd as (
    update public.discord_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1,
      -- Le destinataire est résolu MAINTENANT : dirigeant actuel de l'entreprise.
      recipient_discord_id = (select l.discord_id from public.company_leaders l
                              where l.company_id = o.company_id and l.ended_at is null)
    from due where o.id = due.id
    returning o.*
  )
  select u.id, u.event_type, u.company_id, u.message, u.link, u.attempts, u.recipient_discord_id, c.name
  from upd u left join public.companies c on c.id = u.company_id;
end $$;

create or replace function public.discord_outbox_complete(p_id uuid, p_message_id text)
returns void language sql security definer
set search_path = '' as $$
  update public.discord_outbox set status = 'sent', sent_at = now(), locked_at = null,
    discord_message_id = p_message_id, last_error = null
  where id = p_id and status = 'sending'
$$;

-- Échec : retentative avec backoff exponentiel (1, 2, 4… min, max 1 h), puis
-- abandon (« dead ») après max_attempts — consultable et relançable.
create or replace function public.discord_outbox_fail(p_id uuid, p_error text, p_retry_after_seconds int default null)
returns void language sql security definer
set search_path = '' as $$
  update public.discord_outbox set
    status = case when attempts >= max_attempts then 'dead' else 'failed' end,
    locked_at = null,
    last_error = left(p_error, 500),
    next_attempt_at = now() + make_interval(secs => coalesce(p_retry_after_seconds,
                        least(3600, 60 * power(2, greatest(attempts - 1, 0)))::int))
  where id = p_id and status = 'sending'
$$;

-- Relance manuelle depuis l'interface (permission discord.manage).
create or replace function public.discord_outbox_retry(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_perm('discord.manage');
  update public.discord_outbox set status = 'pending', next_attempt_at = now(),
    max_attempts = greatest(max_attempts, attempts + 3)
  where id = p_id and status in ('failed', 'dead');
  if not found then raise exception 'Message introuvable ou non relançable' using errcode = 'P0002'; end if;
  perform private.audit('discord_retry', 'discord_outbox', p_id::text, null, null, 'discord');
end $$;

-- Paramètres Discord pour l'Edge Function.
create or replace function public.discord_config()
returns jsonb language sql stable security definer
set search_path = '' as $$
  select private.setting('discord')
$$;

-- -----------------------------------------------------------------------------
-- PDF des bulletins : file de génération et reprise après échec
-- -----------------------------------------------------------------------------
create or replace function public.assessment_pdf_pending(p_limit int default 10)
returns setof public.tax_assessments language sql stable security definer
set search_path = '' as $$
  select * from public.tax_assessments where pdf_status in ('pending', 'failed') order by issued_at limit p_limit
$$;

create or replace function public.assessment_pdf_result(p_id uuid, p_path text, p_error text)
returns void language sql security definer
set search_path = '' as $$
  update public.tax_assessments set
    pdf_status = case when p_error is null then 'generated' else 'failed' end,
    pdf_path = coalesce(p_path, pdf_path), pdf_error = left(p_error, 500)
  where id = p_id and pdf_status <> 'generated'
$$;

-- Relance manuelle de la génération (l'enregistrement fiscal n'est jamais perdu).
create or replace function public.assessment_pdf_retry(p_id uuid)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  perform private.require_perm('finance.declarations');
  update public.tax_assessments set pdf_status = 'pending', pdf_error = null where id = p_id and pdf_status = 'failed';
  if not found then raise exception 'Bulletin introuvable ou non en échec' using errcode = 'P0002'; end if;
end $$;

revoke all on function public.discord_outbox_claim(int), public.discord_outbox_complete(uuid, text),
  public.discord_outbox_fail(uuid, text, int), public.discord_config(),
  public.assessment_pdf_pending(int), public.assessment_pdf_result(uuid, text, text) from public, anon, authenticated;
grant execute on function public.discord_outbox_claim(int), public.discord_outbox_complete(uuid, text),
  public.discord_outbox_fail(uuid, text, int), public.discord_config(),
  public.assessment_pdf_pending(int), public.assessment_pdf_result(uuid, text, text) to service_role;
grant execute on function public.discord_outbox_retry(uuid), public.assessment_pdf_retry(uuid) to authenticated;
grant usage on schema private to service_role;
