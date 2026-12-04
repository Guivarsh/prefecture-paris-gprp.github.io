-- =============================================================================
-- 0065 — Informations destinées aux services publics.
-- Nouveau public « services » : membres des services publics (espace budget),
-- y compris les comptes en attente. Publication : info.publish ou budget.manage.
-- Comme les autres, une information « fenêtre » s'ouvre à la connexion
-- jusqu'à « J'ai lu ».
-- =============================================================================

alter table public.announcements drop constraint announcements_audience_check;
alter table public.announcements add constraint announcements_audience_check check (audience in ('prefecture', 'entreprises', 'tous', 'services'));

create or replace function private.is_service_member() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.budget_account_members m join public.profiles p on p.discord_id = m.discord_id
    join public.budget_accounts a on a.id = m.account_id
    where p.id = auth.uid() and p.status in ('pending', 'approved') and m.revoked_at is null and a.active and a.kind = 'service')
$$;

create or replace function private.can_publish_audience(p_audience text) returns boolean language sql stable security definer set search_path = '' as $$
  select case p_audience
    when 'prefecture' then private.has_perm('info.publish')
    when 'entreprises' then private.has_perm('info.companies')
    when 'tous' then private.has_perm('info.publish') and private.has_perm('info.companies')
    when 'services' then private.has_any_perm(array['info.publish', 'budget.manage'])
    else false end
$$;

create or replace function private.can_read_announcement(p_id uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.announcements a where a.id = p_id and (
    private.can_publish_audience(a.audience)
    or (a.archived_at is null and (a.expires_on is null or a.expires_on >= (now() at time zone 'Europe/Paris')::date) and (
      (a.audience in ('prefecture', 'tous') and private.is_approved())
      or (a.audience in ('entreprises', 'tous') and private.is_company_user())
      or (a.audience = 'services' and private.is_service_member())))))
$$;

create or replace function public.announcements_popup()
returns setof public.announcements language sql stable security definer set search_path = '' as $$
  select a.* from public.announcements a
  where a.popup and a.archived_at is null and (a.expires_on is null or a.expires_on >= (now() at time zone 'Europe/Paris')::date)
    and ((a.audience in ('prefecture', 'tous') and private.is_approved()) or (a.audience in ('entreprises', 'tous') and private.is_company_user())
      or (a.audience = 'services' and private.is_service_member()))
    and not exists (select 1 from public.announcement_reads r where r.announcement_id = a.id and r.user_id = auth.uid())
  order by a.published_at
$$;
