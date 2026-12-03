-- Activité des comptes : dernière connexion, présence en direct (page en cours,
-- appareil), pages consultées (30 jours) et dernières actions ; personnes
-- connues (agents, dirigeants) qui ne se sont jamais connectées.
-- Lecture réservée à la permission admin.activity.

insert into public.permissions(code, category, label, description, sensitive) values
  ('admin.activity', 'Administration', 'Voir l’activité des comptes', 'Dernière connexion, présence en direct, pages consultées et actions de chaque compte', true)
on conflict (code) do nothing;
-- Ceux qui gèrent déjà les permissions la reçoivent d'office.
insert into public.user_permissions(user_id, permission_code)
select user_id, 'admin.activity' from public.user_permissions where permission_code = 'admin.permissions'
on conflict do nothing;

create table public.user_presence (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  last_seen_at timestamptz not null default now(),
  visible boolean not null default true,
  path text not null check (length(path) <= 300),
  label text check (label is null or length(label) <= 160),
  device text check (device is null or length(device) <= 80),
  since timestamptz not null default now()   -- arrivée sur la page en cours
);
create table public.page_views (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  at timestamptz not null default now(),
  path text not null check (length(path) <= 300),
  label text check (label is null or length(label) <= 160)
);
create index page_views_user_idx on public.page_views(user_id, at desc);
create index page_views_at_idx on public.page_views(at);
alter table public.user_presence enable row level security;
alter table public.page_views enable row level security;
revoke all on public.user_presence, public.page_views from anon, authenticated;

-- Signal envoyé par le site toutes les 30 s et à chaque changement de page.
create or replace function public.presence_ping(p_path text, p_label text default null, p_device text default null, p_visible boolean default true)
returns void language plpgsql security definer set search_path = '' as $$
declare v_old public.user_presence; v_path text := left(coalesce(nullif(trim(p_path), ''), '/'), 300); v_label text := left(nullif(trim(p_label), ''), 160);
begin
  if auth.uid() is null or not exists (select 1 from public.profiles where id = auth.uid()) then return; end if;
  select * into v_old from public.user_presence where user_id = auth.uid();
  insert into public.user_presence(user_id, last_seen_at, visible, path, label, device, since)
  values (auth.uid(), now(), coalesce(p_visible, true), v_path, v_label, left(nullif(trim(p_device), ''), 80), now())
  on conflict (user_id) do update set last_seen_at = now(), visible = excluded.visible, path = excluded.path, label = excluded.label,
    device = coalesce(excluded.device, public.user_presence.device),
    since = case when public.user_presence.path = excluded.path and public.user_presence.last_seen_at > now() - interval '10 minutes'
                 then public.user_presence.since else now() end;
  -- Historique : nouvelle page, ou retour sur la même après 10 minutes d'absence.
  if v_old.user_id is null or v_old.path is distinct from v_path or v_old.last_seen_at < now() - interval '10 minutes' then
    insert into public.page_views(user_id, path, label) values (auth.uid(), v_path, v_label);
  end if;
  -- Conservation : 30 jours.
  if random() < 0.02 then delete from public.page_views where at < now() - interval '30 days'; end if;
end $$;

-- Précision lisible de la page (nom de l'entreprise, de l'agent, du compte…).
create or replace function private.activity_target(p_path text)
returns text language plpgsql stable security definer set search_path = '' as $$
declare m text[]; v uuid;
begin
  m := regexp_match(p_path, '^/(entreprise|rh/agents|admin/comptes|budget/compte)/([0-9a-f-]{36})');
  if m is null then return null; end if;
  v := m[2]::uuid;
  return case m[1]
    when 'entreprise' then (select name from public.companies where id = v)
    when 'rh/agents' then (select first_name || ' ' || upper(last_name) from public.agents where id = v)
    when 'admin/comptes' then (select coalesce(rp_name, discord_username) from public.profiles where id = v)
    when 'budget/compte' then (select name from public.budget_accounts where id = v) end;
exception when others then return null;
end $$;

create or replace function public.admin_activity_list()
returns table(kind text, user_id uuid, name text, discord_username text, avatar_url text, photo_path text, discord_id text, account_status text,
  role text, first_login_at timestamptz, last_login_at timestamptz, last_seen_at timestamptz, presence text,
  path text, label text, target text, device text, on_page_since timestamptz, actions_7d int)
language plpgsql stable security definer set search_path = '' as $$
#variable_conflict use_column
begin
  perform private.require_perm('admin.activity');
  return query
  select 'compte'::text, p.id, coalesce(p.rp_name, p.discord_username, 'Sans nom'), p.discord_username, p.avatar_url, p.photo_path, p.discord_id, p.status::text,
    concat_ws(' · ', g.name, s.name), u.created_at, u.last_sign_in_at, pr.last_seen_at,
    case when pr.last_seen_at > now() - interval '90 seconds' and pr.visible then 'en_ligne'
         when pr.last_seen_at > now() - interval '15 minutes' then 'inactif' else 'hors_ligne' end,
    pr.path, pr.label, private.activity_target(pr.path), pr.device, pr.since,
    (select count(*)::int from public.audit_log a where a.actor_id = p.id and a.at > now() - interval '7 days')
  from public.profiles p
  left join auth.users u on u.id = p.id
  left join public.user_presence pr on pr.user_id = p.id
  left join public.grades g on g.id = p.grade_id
  left join public.services s on s.id = p.service_id
  union all
  -- Agents en poste et dirigeants actuels sans compte : jamais connectés.
  select 'jamais', null, x.name, null, null, null, x.discord_id, null, x.role, null, null, null, 'jamais', null, null, null, null, null, 0
  from (
    select distinct on (discord_id) discord_id, name, role from (
      select a.discord_id, a.first_name || ' ' || upper(a.last_name) as name, concat_ws(' · ', 'Agent', g.name, s.name) as role, 0 as o
      from public.agents a left join public.grades g on g.id = a.grade_id left join public.services s on s.id = a.service_id
      where a.departure_date is null or a.departure_date > current_date
      union all
      select l.discord_id, l.rp_name, 'Dirigeant · ' || c.name, 1
      from public.company_leaders l join public.companies c on c.id = l.company_id
      where l.ended_at is null and c.active
    ) y order by discord_id, o
  ) x
  where not exists (select 1 from public.profiles p where p.discord_id = x.discord_id);
end $$;

create or replace function public.admin_activity_detail(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_perm('admin.activity');
  return jsonb_build_object(
    'pages', coalesce((select jsonb_agg(jsonb_build_object('at', v.at, 'path', v.path, 'label', v.label, 'target', private.activity_target(v.path)) order by v.at desc)
      from (select * from public.page_views where user_id = p_user and at > now() - interval '24 hours' order by at desc limit 200) v), '[]'::jsonb),
    'actions', coalesce((select jsonb_agg(jsonb_build_object('at', a.at, 'action', a.action, 'entity', a.entity, 'module', a.module, 'result', a.result) order by a.at desc)
      from (select * from public.audit_log where actor_id = p_user order by at desc limit 50) a), '[]'::jsonb),
    'pages_7d', (select count(*) from public.page_views where user_id = p_user and at > now() - interval '7 days'),
    'days_active_30d', (select count(distinct (at at time zone 'Europe/Paris')::date) from public.page_views where user_id = p_user and at > now() - interval '30 days'));
end $$;

revoke all on function public.presence_ping(text, text, text, boolean), public.admin_activity_list(), public.admin_activity_detail(uuid) from public, anon;
grant execute on function public.presence_ping(text, text, text, boolean), public.admin_activity_list(), public.admin_activity_detail(uuid) to authenticated;
