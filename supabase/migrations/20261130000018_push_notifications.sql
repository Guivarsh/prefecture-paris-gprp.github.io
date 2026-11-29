-- =============================================================================
-- 0018 — Notifications sur téléphone et ordinateur (Web Push) et réglages par
-- catégorie : « dans le site » et « sur mes appareils », avec test.
-- Les clés VAPID sont générées par l'Edge Function push-dispatch et gardées
-- dans le schéma privé (jamais lisibles par le navigateur, sauf la clé publique).
-- =============================================================================
create table private.push_keys (
  id boolean primary key default true check (id),
  public_key text not null,
  private_jwk jsonb not null,
  created_at timestamptz not null default now()
);

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  endpoint text not null unique check (endpoint ~ '^https://' and length(endpoint) <= 1000),
  p256dh text not null check (p256dh ~ '^[A-Za-z0-9_-]{80,100}$'),
  auth text not null check (auth ~ '^[A-Za-z0-9_-]{16,40}$'),
  label text check (label is null or length(label) <= 80),
  created_at timestamptz not null default now(),
  last_success_at timestamptz,
  failures int not null default 0
);
create index push_subscriptions_user_idx on public.push_subscriptions(user_id);

alter table public.notification_preferences add column push boolean not null default true;

create table public.push_outbox (
  id uuid primary key default gen_random_uuid(),
  notification_id uuid not null unique references public.notifications(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed', 'dead')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default now(),
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz not null default now()
);
create index push_outbox_due_idx on public.push_outbox(status, next_attempt_at);

-- Les préférences valent aussi pour les dirigeants (comptes en attente rattachés).
create or replace function private.require_profile()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = auth.uid() and status in ('pending', 'approved')) then
    raise exception 'Compte non autorisé' using errcode = '42501';
  end if;
end $$;

drop function public.set_notification_preference(text, boolean);
create or replace function public.set_notification_preference(p_category text, p_in_app boolean, p_push boolean default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_profile();
  if p_category !~ '^[a-z_]{2,40}$' then raise exception 'Catégorie invalide' using errcode = '22023'; end if;
  insert into public.notification_preferences(user_id, category, in_app, push)
  values (auth.uid(), p_category, coalesce(p_in_app, true), coalesce(p_push, true))
  on conflict (user_id, category) do update set in_app = coalesce(p_in_app, public.notification_preferences.in_app),
    push = coalesce(p_push, public.notification_preferences.push);
end $$;

-- Mise en file à chaque notification, si la personne a un appareil abonné et
-- n'a pas coupé cette catégorie.
create or replace function private.push_enqueue()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.push_subscriptions where user_id = new.user_id)
     and coalesce((select push from public.notification_preferences where user_id = new.user_id and category = new.category), true) then
    insert into public.push_outbox(notification_id, user_id) values (new.id, new.user_id) on conflict do nothing;
  end if;
  return null;
end $$;
create trigger notifications_push after insert on public.notifications for each row execute function private.push_enqueue();

-- -----------------------------------------------------------------------------
-- RPC utilisateur
-- -----------------------------------------------------------------------------
create or replace function public.push_public_key()
returns text language sql stable security definer set search_path = '' as $$
  select public_key from private.push_keys where auth.uid() is not null
$$;

create or replace function public.push_subscribe(p_endpoint text, p_p256dh text, p_auth text, p_label text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_profile();
  -- Un même navigateur réabonné par une autre personne change de propriétaire.
  insert into public.push_subscriptions(user_id, endpoint, p256dh, auth, label)
  values (auth.uid(), p_endpoint, p_p256dh, p_auth, nullif(trim(coalesce(p_label, '')), ''))
  on conflict (endpoint) do update set user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
    label = excluded.label, failures = 0, created_at = now()
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.push_unsubscribe(p_id uuid default null, p_endpoint text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.push_subscriptions where user_id = auth.uid() and (id = p_id or endpoint = p_endpoint);
end $$;

-- Notification de test envoyée à tous les appareils de la personne.
create or replace function public.push_test()
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform private.require_profile();
  if not exists (select 1 from public.push_subscriptions where user_id = auth.uid()) then
    raise exception 'Aucun appareil abonné : activez d''abord les notifications sur cet appareil' using errcode = '22023';
  end if;
  insert into public.notifications(user_id, category, title, body, link, priority)
  values (auth.uid(), 'test', 'Notification de test', 'Les notifications fonctionnent sur vos appareils.', '/notifications/reglages', 'normal')
  returning id into v_id;
  return v_id;
end $$;

-- -----------------------------------------------------------------------------
-- RPC du service d'envoi (service_role uniquement)
-- -----------------------------------------------------------------------------
create or replace function public.push_keys_get()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('publicKey', public_key, 'privateJwk', private_jwk) from private.push_keys
$$;
create or replace function public.push_keys_init(p_public text, p_private jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
begin
  insert into private.push_keys(public_key, private_jwk) values (p_public, p_private) on conflict (id) do nothing;
  return public.push_keys_get();
end $$;

create or replace function public.push_outbox_claim(p_limit int default 50)
returns table (id uuid, title text, body text, link text, priority text, category text, subscriptions jsonb)
language plpgsql security definer set search_path = '' as $$
begin
  return query
  with due as (
    select o.id from public.push_outbox o
    where (o.status in ('pending', 'failed') and o.next_attempt_at <= now()) or (o.status = 'sending' and o.locked_at < now() - interval '5 minutes')
    order by o.created_at limit p_limit for update skip locked
  ), upd as (
    update public.push_outbox o set status = 'sending', locked_at = now(), attempts = o.attempts + 1 from due where o.id = due.id returning o.*
  )
  select u.id, n.title, n.body, n.link, n.priority, n.category,
    coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'endpoint', s.endpoint, 'p256dh', s.p256dh, 'auth', s.auth))
              from public.push_subscriptions s where s.user_id = u.user_id), '[]'::jsonb)
  from upd u join public.notifications n on n.id = u.notification_id;
end $$;

-- p_ok : au moins un appareil a reçu ; p_gone : abonnements expirés à supprimer.
create or replace function public.push_outbox_result(p_id uuid, p_ok boolean, p_retry boolean, p_error text, p_gone uuid[], p_delivered uuid[])
returns void language plpgsql security definer set search_path = '' as $$
declare v_attempts int;
begin
  delete from public.push_subscriptions where id = any(coalesce(p_gone, '{}'));
  update public.push_subscriptions set last_success_at = now(), failures = 0 where id = any(coalesce(p_delivered, '{}'));
  select attempts into v_attempts from public.push_outbox where id = p_id;
  update public.push_outbox set
    status = case when p_ok then 'sent' when p_retry and v_attempts < 5 then 'failed' else 'dead' end,
    sent_at = case when p_ok then now() end, last_error = left(p_error, 500), locked_at = null,
    next_attempt_at = now() + make_interval(secs => 30 * power(2, least(v_attempts, 6)))
  where id = p_id;
end $$;

-- -----------------------------------------------------------------------------
-- RLS
-- -----------------------------------------------------------------------------
alter table public.push_subscriptions enable row level security;
alter table public.push_outbox enable row level security;
revoke all on public.push_subscriptions, public.push_outbox from anon, authenticated;
grant select (id, user_id, label, created_at, last_success_at, failures, endpoint) on public.push_subscriptions to authenticated;
create policy push_subscriptions_self on public.push_subscriptions for select to authenticated using (user_id = auth.uid());
revoke all on private.push_keys from public, anon, authenticated;

grant execute on function public.set_notification_preference(text, boolean, boolean), public.push_public_key(),
  public.push_subscribe(text, text, text, text), public.push_unsubscribe(uuid, text), public.push_test() to authenticated;
revoke all on function public.push_keys_get(), public.push_keys_init(text, jsonb), public.push_outbox_claim(int),
  public.push_outbox_result(uuid, boolean, boolean, text, uuid[], uuid[]) from public, anon, authenticated;
grant execute on function public.push_keys_get(), public.push_keys_init(text, jsonb), public.push_outbox_claim(int),
  public.push_outbox_result(uuid, boolean, boolean, text, uuid[], uuid[]) to service_role;
