-- Mode « gyrophare » : alertes rouges en cours (personne signalée, confirmée, encore présente
-- dans les locaux). Visible des agents de la Sécurité (registre ou signalements) ; le motif du
-- signalement n'est jamais renvoyé ici.
create or replace function public.security_active_alerts()
returns table (visit_id uuid, visitor_id uuid, ref text, name text, arrived_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select v.id, v.visitor_id, v.ref, trim(coalesce(v.first_name, '') || ' ' || upper(v.last_name)), v.arrived_at
  from public.visits v
  where v.status = 'present' and v.match_status = 'confirme'
    and (private.has_perm('security.visitors') or private.has_perm('security.watchlist'))
  order by v.arrived_at desc
  limit 10
$$;
revoke all on function public.security_active_alerts() from public, anon;
grant execute on function public.security_active_alerts() to authenticated;
