-- =============================================================================
-- 0061 — Recherche globale (barre de recherche de tous les espaces).
-- La fonction s'exécute avec les droits de l'appelant (security invoker) :
-- chaque section ne renvoie que ce que la sécurité par ligne (RLS) laisse voir
-- à ce compte. Une table illisible pour lui est simplement ignorée.
-- Sans connexion (espace citoyen) : uniquement les publications citoyennes.
-- Accents et majuscules ignorés ; 6 résultats au plus par catégorie.
-- =============================================================================

create or replace function public.fold_text(p text)
returns text language sql immutable parallel safe set search_path = '' as $$
  select lower(translate(coalesce(p, ''),
    'àâäáãåçéèêëíìîïñóòôöõúùûüýÿœÀÂÄÁÃÅÇÉÈÊËÍÌÎÏÑÓÒÔÖÕÚÙÛÜÝŸŒ',
    'aaaaaaceeeeiiiinooooouuuuyyoAAAAAACEEEEIIIINOOOOOUUUUYYO'))
$$;

create or replace function public.global_search(p_q text)
returns table (kind text, id text, title text, subtitle text, link text)
language plpgsql stable security invoker set search_path = '' as $$
declare
  q text := public.fold_text(trim(coalesce(p_q, '')));
  pat text;
  v_uid uuid := auth.uid();
  v_staff boolean := false;
begin
  if length(q) < 2 then return; end if;
  if length(q) > 80 then q := left(q, 80); end if;
  pat := '%' || replace(replace(replace(q, '\', '\\'), '%', '\%'), '_', '\_') || '%';

  -- Publications citoyennes (publiques)
  return query
  select 'citoyen'::text, p.id::text, coalesce(p.ref || ' — ', '') || p.title,
    case when p.kind = 'arrete' then 'Arrêté · ' || case p.state when 'en_vigueur' then 'en vigueur' when 'a_venir' then 'à venir' when 'abroge' then 'abrogé' else 'expiré' end
      else 'Information citoyenne' end,
    case when p.kind = 'arrete' then '/citoyens/arretes/' else '/citoyens/informations/' end || p.id
  from public.citizen_posts_public('arrete') p
  where public.fold_text(coalesce(p.ref, '') || ' ' || p.title || ' ' || coalesce(p.summary, '') || ' ' || coalesce(p.category, '')) like pat
  union all
  select * from (
    select 'citoyen'::text, p.id::text, p.title, 'Information citoyenne'::text, '/citoyens/informations/' || p.id
    from public.citizen_posts_public('information') p
    where public.fold_text(p.title || ' ' || coalesce(p.summary, '') || ' ' || coalesce(p.category, '')) like pat
    limit 6) x
  limit 8;

  if v_uid is null then return; end if;
  v_staff := coalesce((select status = 'approved' from public.profiles where profiles.id = v_uid), false);

  -- Agents
  begin
    return query
    select 'agent'::text, a.id::text, a.first_name || ' ' || upper(a.last_name),
      concat_ws(' · ', a.matricule, a.position, case when a.departure_date is not null then 'parti' end), '/rh/agents/' || a.id
    from public.agents a
    where a.removed_at is null and public.fold_text(a.first_name || ' ' || a.last_name || ' ' || a.last_name || ' ' || a.first_name || ' ' || a.matricule || ' ' || a.discord_id) like pat
    order by a.departure_date nulls first, a.last_name limit 6;
  exception when insufficient_privilege then null; end;

  -- Entreprises
  begin
    return query
    select 'entreprise'::text, c.id::text, c.name, concat_ws(' · ', c.code, c.activity, case when not c.active then 'inactive' end), '/entreprise/' || c.id
    from public.companies c
    where public.fold_text(c.name || ' ' || c.code || ' ' || coalesce(c.activity, '') || ' ' || array_to_string(c.aliases, ' ')) like pat
    order by c.active desc, c.name limit 6;
  exception when insufficient_privilege then null; end;

  -- Services publics (comptes budgétaires)
  begin
    return query
    select 'service'::text, b.id::text, b.name, 'Service public · ' || b.code, '/budget/compte/' || b.id
    from public.budget_accounts b
    where public.fold_text(b.name || ' ' || b.code) like pat
    order by b.active desc, b.name limit 6;
  exception when insufficient_privilege then null; end;

  -- Contrats
  begin
    return query
    select 'contrat'::text, ct.id::text, ct.ref || ' — ' || coalesce(a.first_name || ' ' || upper(a.last_name), ''),
      initcap(replace(ct.kind, '_', ' ')) || ' · ' || replace(ct.status, '_', ' '),
      case when private.has_any_perm(array['rh.read', 'rh.contracts', 'rh.countersign']) then '/rh/contrats/' else '/mes-contrats/' end || ct.id
    from public.contracts ct left join public.agents a on a.id = ct.agent_id
    where public.fold_text(ct.ref || ' ' || coalesce(a.first_name || ' ' || a.last_name, '')) like pat
    order by ct.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Déclarations fiscales
  begin
    return query
    select 'declaration'::text, d.id::text, d.ref || ' — ' || c.name, 'Déclaration · ' || d.period || ' · ' || replace(d.status, '_', ' '),
      case when private.has_any_perm(array['finance.read', 'finance.declarations']) then '/fiscalite/declarations/' || d.id else '/entreprise/' || d.company_id end
    from public.tax_declarations d join public.companies c on c.id = d.company_id
    where public.fold_text(d.ref || ' ' || c.name || ' ' || d.period) like pat
    order by d.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Licences et autorisations
  begin
    return query
    select 'licence'::text, l.id::text, l.ref || ' — ' || t.name, concat_ws(' · ', coalesce(c.name, l.requester_name), l.number, l.status), '/autorisations/' || l.id
    from public.licence_requests l join public.licence_types t on t.id = l.type_id left join public.companies c on c.id = l.company_id
    where public.fold_text(l.ref || ' ' || coalesce(l.number, '') || ' ' || t.name || ' ' || coalesce(c.name, '') || ' ' || coalesce(l.requester_name, '')) like pat
    order by l.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Rendez-vous
  begin
    return query
    select 'rendez_vous'::text, ap.id::text, coalesce(ap.visitor_first_name || ' ', '') || ap.visitor_last_name,
      'Rendez-vous · ' || to_char(ap.starts_at at time zone 'Europe/Paris', 'DD/MM/YYYY HH24:MI') || ' · ' || ap.status, '/calendrier?rdv=' || ap.id
    from public.appointments ap
    where public.fold_text(ap.ref || ' ' || ap.visitor_last_name || ' ' || coalesce(ap.visitor_first_name, '') || ' ' || ap.reason) like pat
    order by ap.starts_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Demandes de rendez-vous citoyennes
  begin
    return query
    select 'demande_citoyen'::text, ca.id::text, ca.citizen_first_name || ' ' || ca.citizen_last_name,
      'Demande ' || ca.ref || ' · ' || replace(ca.status, '_', ' '),
      case when ca.citizen_id = v_uid then '/citoyens/rendez-vous' else '/rendez-vous-citoyens?id=' || ca.id end
    from public.citizen_appointments ca
    where public.fold_text(ca.ref || ' ' || ca.citizen_first_name || ' ' || ca.citizen_last_name || ' ' || ca.reason) like pat
    order by ca.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Identités citoyennes (agents habilités)
  begin
    return query
    select 'identite'::text, ci.profile_id::text, split_part(ci.first_name, ',', 1) || ' ' || ci.last_name, 'Carte n° ' || ci.id_number || ' · ' || replace(ci.status, '_', ' '),
      '/identites-citoyens?id=' || ci.profile_id
    from public.citizen_identities ci
    where ci.profile_id <> v_uid and public.fold_text(ci.first_name || ' ' || ci.last_name || ' ' || ci.id_number) like pat
    order by ci.submitted_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Visiteurs (registre)
  begin
    return query
    select 'visiteur'::text, v.id::text, coalesce(v.first_name || ' ', '') || v.last_name, concat_ws(' · ', v.ref, v.organization), '/securite/visiteurs/' || v.id
    from public.visitors v
    where v.merged_into is null and public.fold_text(v.ref || ' ' || v.last_name || ' ' || coalesce(v.first_name, '') || ' ' || coalesce(v.organization, '') || ' ' || coalesce(v.discord_id, '')) like pat
    order by v.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Signalements
  begin
    return query
    select 'signalement'::text, w.id::text, coalesce(w.first_name || ' ', '') || coalesce(w.last_name, ''), concat_ws(' · ', w.ref, w.level, w.status), '/securite/signalements'
    from public.watchlist_entries w
    where public.fold_text(w.ref || ' ' || coalesce(w.last_name, '') || ' ' || coalesce(w.first_name, '') || ' ' || coalesce(array_to_string(w.aliases, ' '), '')) like pat
    limit 6;
  exception when insufficient_privilege then null; end;

  -- Documents
  begin
    return query
    select 'document'::text, dc.id::text, dc.title, concat_ws(' · ', dc.ref, dc.category), '/documents'
    from public.documents dc
    where dc.status <> 'archive' and public.fold_text(dc.ref || ' ' || dc.title || ' ' || coalesce(dc.category, '') || ' ' || coalesce(dc.description, '')) like pat
    order by dc.pinned desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Informations internes
  begin
    return query
    select 'information'::text, an.id::text, an.title, case an.kind when 'note_service' then 'Note de service' else 'Information' end || ' · ' || to_char(an.published_at at time zone 'Europe/Paris', 'DD/MM/YYYY'),
      '/informations/' || an.id
    from public.announcements an
    where an.archived_at is null and public.fold_text(an.title || ' ' || an.body) like pat
    order by an.published_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Tâches
  begin
    return query
    select 'tache'::text, tk.id::text, tk.title, 'Tâche · ' || replace(tk.status, '_', ' '), '/taches'
    from public.tasks tk
    where public.fold_text(tk.title || ' ' || coalesce(tk.description, '')) like pat
    order by tk.created_at desc limit 6;
  exception when insufficient_privilege then null; end;

  -- Comptes (administration)
  if v_staff and private.has_perm('admin.users') then
    return query
    select 'compte'::text, pr.id::text, coalesce(pr.rp_name, pr.discord_username, 'Compte'), concat_ws(' · ', pr.discord_username, pr.status), '/admin/comptes/' || pr.id
    from public.profiles pr
    where public.fold_text(coalesce(pr.rp_name, '') || ' ' || coalesce(pr.discord_username, '') || ' ' || coalesce(pr.discord_id, '')) like pat
    order by pr.created_at desc limit 6;
  end if;
end $$;

revoke all on function public.fold_text(text), public.global_search(text) from public;
grant execute on function public.fold_text(text), public.global_search(text) to anon, authenticated;
