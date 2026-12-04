-- =============================================================================
-- 0062 — Mentions Discord des demandes de moyens.
--
-- * Réglage « budget.finance_role » : rôle Discord des Finances publiques,
--   mentionné sur les messages qui leur sont destinés (nouvelle demande,
--   réponse d'un service, prévision à valider). Vide = aucune mention.
-- * Nouvelle demande : le message mentionne aussi le rôle du service concerné
--   et affiche son nom (il affichait « Préfecture »). Il reste publié dans le
--   salon de l'événement (celui des finances), pas dans le salon du service.
-- =============================================================================

insert into public.settings_versions(key, version, value, reason)
select 'budget.finance_role', 1, '{"role": null}'::jsonb, 'Création du réglage'
where not exists (select 1 from public.settings_versions where key = 'budget.finance_role');

create or replace function private.budget_finance_role()
returns text language sql stable security definer set search_path = '' as $$
  select nullif(private.setting('budget.finance_role') ->> 'role', '')
$$;

-- Événements destinés aux finances : publiés dans le salon de l'événement, avec la mention des Finances publiques.
create or replace function private.budget_event(p_code text, p_key text, p_account uuid, p_link text, p_vars jsonb, p_attachment jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  e public.notification_events; a public.budget_accounts; v_acc uuid := p_account;
  v_fin boolean := p_code in ('budget_demande', 'budget_reponse', 'budget_prevision');
  v_role text := private.budget_finance_role();
  v_service_role text;
begin
  select * into e from public.notification_events where code = p_code;
  if e.code is null or not e.enabled then return; end if;
  -- Bulletin de demande : le service est celui du document.
  if v_acc is null and p_code = 'budget_demande' and p_key ~ '^doc-[0-9a-f-]{36}$' then
    select d.account_id into v_acc from public.budget_documents d where d.id = substr(p_key, 5)::uuid;
  end if;
  if v_acc is not null then select * into a from public.budget_accounts where id = v_acc; end if;
  -- Une réponse vient du service lui-même : on ne le mentionne pas.
  v_service_role := case when p_code = 'budget_reponse' then null else a.discord_role_id end;
  insert into public.discord_outbox(event_type, idempotency_key, target, message, link, payload, mention_role_id, budget_account_id)
  values (p_code, p_key, case when a.id is not null then 'role' else 'channel' end, e.label, p_link,
    coalesce(p_vars, '{}'::jsonb) || jsonb_build_object('service', coalesce(a.name, p_vars ->> 'service', 'Préfecture'))
      || case when p_attachment is not null then jsonb_build_object('attachment', p_attachment) else '{}'::jsonb end
      || case when v_fin and v_role is not null and v_role is distinct from v_service_role then jsonb_build_object('extra_roles', jsonb_build_array(v_role)) else '{}'::jsonb end,
    v_service_role, case when v_fin then null else a.id end)
  on conflict (idempotency_key) do nothing;
end $$;

-- La nouvelle demande mentionne le service concerné (son rôle Discord), sauf si un administrateur a déjà choisi une autre mention.
update public.notification_events set mention_mode = 'destinataire',
  description = 'Pour les finances, avec le bulletin de la demande en image. Mentionne le rôle du service et celui des Finances publiques (Budget → Réglages).'
where code = 'budget_demande' and mention_mode = 'aucune';
update public.notification_events set description = description || ' Mentionne le rôle des Finances publiques (Budget → Réglages).'
where code in ('budget_reponse', 'budget_prevision') and description not like '%Finances publiques (Budget%';

create or replace function public.budget_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.has_any_perm(array['budget.read', 'budget.manage', 'budget.decide']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  return jsonb_build_object('doubleValidation', private.budget_dv(), 'financeRole', private.budget_finance_role());
end $$;

create or replace function public.budget_finance_role_save(p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare v_role text := nullif(trim(coalesce(p_role, '')), ''); v_old text := private.budget_finance_role(); v_version int;
begin
  if not private.has_any_perm(array['budget.manage', 'discord.manage']) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  if v_role is not null and v_role !~ '^[0-9]{5,25}$' then raise exception 'Identifiant numérique du rôle attendu' using errcode = '22023'; end if;
  if v_role is not distinct from v_old then return; end if;
  select coalesce(max(version), 0) + 1 into v_version from public.settings_versions where key = 'budget.finance_role';
  insert into public.settings_versions(key, version, value, reason, created_by)
  values ('budget.finance_role', v_version, jsonb_build_object('role', v_role), 'Rôle Discord des Finances publiques', auth.uid());
  perform private.audit('setting_change', 'settings', 'budget.finance_role', jsonb_build_object('role', v_old), jsonb_build_object('role', v_role), 'budget');
end $$;
revoke all on function public.budget_finance_role_save(text) from public, anon;
grant execute on function public.budget_finance_role_save(text) to authenticated;
