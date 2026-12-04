-- Notifications effacées : elles ne doivent pas réapparaître.
-- Les tâches périodiques (fiscalité, rappels…) renvoient leurs notifications avec
-- une clé de dédoublonnage ; tant que la notification existait, le doublon était
-- ignoré, mais une fois effacée, elle était recréée au passage suivant.
-- On garde désormais la trace des clés effacées pour chaque compte.
create table private.notification_dismissals (
  user_id uuid not null, -- sans clé étrangère : la suppression d'un compte efface ses notifications en cascade
  dedupe_key text not null,
  dismissed_at timestamptz not null default now(),
  primary key (user_id, dedupe_key)
);

create or replace function private.notification_remember_dismissal()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if old.dedupe_key is not null then
    insert into private.notification_dismissals(user_id, dedupe_key) values (old.user_id, old.dedupe_key)
    on conflict do nothing;
  end if;
  return old;
end $$;
create trigger notifications_remember_dismissal after delete on public.notifications
  for each row execute function private.notification_remember_dismissal();

create or replace function private.notification_skip_dismissed()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.dedupe_key is not null and exists (
      select 1 from private.notification_dismissals d where d.user_id = new.user_id and d.dedupe_key = new.dedupe_key) then
    return null;
  end if;
  return new;
end $$;
create trigger notifications_skip_dismissed before insert on public.notifications
  for each row execute function private.notification_skip_dismissed();
