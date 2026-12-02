-- Demandes d'accès venant de personnes déjà enregistrées comme dirigeant (ou déclarant) d'une entreprise :
-- on affiche l'entreprise concernée et on permet d'accepter la demande « en PDG » d'un clic.

-- Entreprises auxquelles un identifiant Discord a déjà accès.
create or replace function private.company_links(p_discord text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(jsonb_build_object('company_id', c.id, 'name', c.name,
      'role', case when l.id is not null then 'dirigeant' else a.role end, 'leader', l.id is not null) order by c.name), '[]'::jsonb)
  from public.companies c
  left join public.company_leaders l on l.company_id = c.id and l.discord_id = p_discord and l.ended_at is null
  left join lateral (select x.role from public.company_access x where x.company_id = c.id and x.discord_id = p_discord
      and x.revoked_at is null and (x.valid_until is null or x.valid_until > now()) order by x.granted_at desc limit 1) a on true
  where p_discord is not null and (l.id is not null or a.role is not null)
$$;

-- Les demandes d'accès dirigeant incluent désormais les personnes déjà rattachées (colonne companies).
drop function if exists public.company_access_requests();
create function public.company_access_requests()
returns table (profile_id uuid, discord_id text, discord_username text, first_name text, last_name text, company_name text,
  request_note text, requested_at timestamptz, companies jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, p.discord_id, p.discord_username, coalesce(p.first_name, ''), coalesce(p.last_name, ''),
    coalesce(p.company_name, ''), p.request_note, coalesce(p.requested_at, p.created_at), private.company_links(p.discord_id)
  from public.profiles p
  where private.has_perm('companies.manage') and p.status = 'pending' and p.discord_id is not null
    and (p.access_kind = 'entreprise' or (p.access_kind is null and jsonb_array_length(private.company_links(p.discord_id)) > 0))
  order by coalesce(p.requested_at, p.created_at)
$$;

-- Liens entreprise des comptes en attente (page Administration → Comptes).
create or replace function public.pending_company_links()
returns table (profile_id uuid, companies jsonb)
language sql stable security definer set search_path = '' as $$
  select p.id, private.company_links(p.discord_id) from public.profiles p
  where private.has_any_perm(array['admin.users', 'companies.manage']) and p.status = 'pending'
    and jsonb_array_length(private.company_links(p.discord_id)) > 0
$$;

-- Accepter la demande en PDG : le compte est approuvé comme compte entreprise (pas de fiche agent créée).
create or replace function public.company_access_approve(p_user uuid, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.profiles; v_links jsonb;
begin
  if not private.has_any_perm(array['admin.users', 'companies.manage']) then
    raise exception 'Action réservée à l''administration des comptes ou à la gestion des entreprises' using errcode = '42501';
  end if;
  select * into v from public.profiles where id = p_user for update;
  if not found then raise exception 'Compte introuvable' using errcode = 'P0002'; end if;
  if p_user = auth.uid() then raise exception 'Vous ne pouvez pas approuver votre propre compte' using errcode = '42501'; end if;
  if v.status = 'approved' then return; end if;
  if v.status <> 'pending' then raise exception 'Seule une demande en attente peut être acceptée ici' using errcode = '22023'; end if;
  v_links := private.company_links(v.discord_id);
  if jsonb_array_length(v_links) = 0 then
    raise exception 'Cette personne n''est rattachée à aucune entreprise : créez l''entreprise ou rattachez-la d''abord' using errcode = '22023';
  end if;
  update public.profiles set status = 'approved', access_kind = 'entreprise',
    company_name = coalesce(nullif(company_name, ''), v_links->0->>'name'),
    rp_name = coalesce(rp_name, (select l.rp_name from public.company_leaders l where l.discord_id = v.discord_id and l.ended_at is null limit 1), discord_username),
    approved_at = now(), approved_by = auth.uid()
  where id = p_user;
  insert into public.access_events(user_id, action, from_status, to_status, reason, actor_id)
  values (p_user, 'status_changed', v.status, 'approved', coalesce(p_reason, 'Demande acceptée en dirigeant d''entreprise'), auth.uid());
  perform private.audit('account_status', 'profiles', p_user::text, jsonb_build_object('status', v.status, 'access_kind', v.access_kind),
    jsonb_build_object('status', 'approved', 'access_kind', 'entreprise', 'entreprises', v_links), 'admin', p_reason);
  perform private.notify(p_user, 'compte', 'Votre accès entreprise a été approuvé', null, '/', 'high');
end $$;

grant execute on function public.company_access_requests(), public.pending_company_links(), public.company_access_approve(uuid, text) to authenticated;
