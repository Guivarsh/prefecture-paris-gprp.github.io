-- =============================================================================
-- 0035 — Alertes d'incohérence sur les déclarations des entreprises.
-- Chaque déclaration déposée est contrôlée automatiquement (règles réglables
-- dans le site, seuils par niveau : 1 information, 2 attention, 3 grave).
-- Les alertes sont internes aux Finances publiques ; elles se classent avec
-- une note et se recalculent après un changement de réglage.
-- =============================================================================

create table public.declaration_alerts (
  id uuid primary key default gen_random_uuid(),
  declaration_id uuid not null references public.tax_declarations(id) on delete cascade,
  company_id uuid not null references public.companies(id),
  period text not null,
  code text not null,
  level int not null check (level between 1 and 3),
  message text not null,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by_name text,
  resolution_note text,
  unique (declaration_id, code)
);
create index declaration_alerts_open_idx on public.declaration_alerts(level desc) where resolved_at is null;
create index declaration_alerts_company_idx on public.declaration_alerts(company_id, period);
alter table public.declaration_alerts enable row level security;
create policy declaration_alerts_read on public.declaration_alerts for select to authenticated
  using (private.has_any_perm(array['finance.read', 'finance.declarations', 'finance.controls', 'finance.rules']));

-- -----------------------------------------------------------------------------
-- Réglages (versionnés dans settings_versions, clé « alertes_declarations »)
-- -----------------------------------------------------------------------------
create or replace function private.declaration_alert_defaults() returns jsonb language sql immutable as $$
  select '{
    "semaines": 4,
    "caMin": 10000,
    "notifier": 3,
    "regles": {
      "sans_activite_incoherente": {"actif": true, "niveau": 2},
      "ca_nul_salaires":           {"actif": true, "niveau": 2},
      "masse_sup_ca":              {"actif": true, "attention": 100, "grave": 200},
      "charges_sup_ca":            {"actif": true, "attention": 100, "grave": 200},
      "baisse_ca":                 {"actif": true, "attention": 50, "grave": 80},
      "hausse_ca":                 {"actif": true, "info": 300},
      "salaries_manquants":        {"actif": true, "attention": 1, "grave": 3},
      "masse_inferieure_registre": {"actif": true, "attention": 20, "grave": 50},
      "charges_ecart_registre":    {"actif": true, "attention": 20, "grave": 50},
      "solde_incoherent":          {"actif": true, "attention": 100, "grave": 200},
      "ca_repetitif":              {"actif": true, "niveau": 1, "nombre": 3},
      "rectif_baisse":             {"actif": true, "attention": 30, "grave": 60},
      "retards_repetes":           {"actif": true, "attention": 3, "grave": 5}
    }
  }'::jsonb
$$;

create or replace function public.declaration_alert_settings() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare d jsonb := private.declaration_alert_defaults(); s jsonb := coalesce(private.setting('alertes_declarations'), '{}'::jsonb); k text;
begin
  if not private.has_any_perm(array['finance.read', 'finance.declarations', 'finance.controls', 'finance.rules']) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  -- Règle par règle : les réglages enregistrés complètent les valeurs par défaut (nouvelles règles incluses).
  for k in select jsonb_object_keys(d -> 'regles') loop
    d := jsonb_set(d, array['regles', k], (d -> 'regles' -> k) || coalesce(s -> 'regles' -> k, '{}'::jsonb));
  end loop;
  return d || (s - 'regles');
end $$;

create or replace function public.declaration_alert_settings_save(p_value jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; r jsonb; n text;
begin
  perform private.require_perm('finance.rules');
  if jsonb_typeof(p_value) <> 'object' or jsonb_typeof(p_value -> 'regles') <> 'object' then raise exception 'Réglages invalides' using errcode = '22023'; end if;
  if coalesce((p_value ->> 'semaines')::int, 0) not between 1 and 26 then raise exception 'Historique : entre 1 et 26 semaines' using errcode = '22023'; end if;
  if coalesce((p_value ->> 'caMin')::numeric, -1) < 0 then raise exception 'Seuil de chiffre d’affaires invalide' using errcode = '22023'; end if;
  if coalesce((p_value ->> 'notifier')::int, 0) not between 1 and 4 then raise exception 'Niveau de notification invalide' using errcode = '22023'; end if;
  for k, r in select * from jsonb_each(p_value -> 'regles') loop
    if not (private.declaration_alert_defaults() -> 'regles') ? k then raise exception 'Règle inconnue : %', k using errcode = '22023'; end if;
    foreach n in array array['info', 'attention', 'grave', 'nombre'] loop
      if r ? n and jsonb_typeof(r -> n) not in ('number', 'null') then raise exception 'Seuil invalide (%, %)', k, n using errcode = '22023'; end if;
      if jsonb_typeof(r -> n) = 'number' and (r ->> n)::numeric < 0 then raise exception 'Seuil négatif (%, %)', k, n using errcode = '22023'; end if;
    end loop;
    if r ? 'niveau' and coalesce((r ->> 'niveau')::int, 0) not between 1 and 3 then raise exception 'Niveau invalide (%)', k using errcode = '22023'; end if;
  end loop;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'alertes_declarations', coalesce(max(version), 0) + 1,
    jsonb_build_object('semaines', (p_value ->> 'semaines')::int, 'caMin', (p_value ->> 'caMin')::bigint, 'notifier', (p_value ->> 'notifier')::int, 'regles', p_value -> 'regles'),
    'Alertes des déclarations', auth.uid()
  from public.settings_versions where key = 'alertes_declarations';
  perform private.audit('declaration_alert_settings_save', 'settings', 'alertes_declarations', null, p_value, 'fiscalite');
end $$;

-- Niveau atteint par une valeur au regard des seuils d'une règle (0 = aucun).
create or replace function private.alert_level(p_rule jsonb, p_value numeric) returns int language sql immutable as $$
  select case
    when p_value is null or not coalesce((p_rule ->> 'actif')::boolean, true) then 0
    when jsonb_typeof(p_rule -> 'grave') = 'number' and p_value >= (p_rule ->> 'grave')::numeric then 3
    when jsonb_typeof(p_rule -> 'attention') = 'number' and p_value >= (p_rule ->> 'attention')::numeric then 2
    when jsonb_typeof(p_rule -> 'info') = 'number' and p_value >= (p_rule ->> 'info')::numeric then 1
    else 0 end
$$;

-- -----------------------------------------------------------------------------
-- Contrôle d'une déclaration
-- -----------------------------------------------------------------------------
create or replace function private.declaration_check(p_id uuid) returns int language plpgsql security definer set search_path = '' as $$
declare
  d public.tax_declarations; s jsonb; r jsonb; v_lvl int; v_max int := 0;
  v_avg numeric; v_n int; v_pct numeric; v_reg_count int; v_reg_masse bigint; v_reg_charges bigint; v_uses_register boolean;
  v_prev_bal bigint; v_prev public.tax_declarations; v_same int; v_late int;
begin
  select * into d from public.tax_declarations where id = p_id;
  if d.id is null or d.office is not null then return 0; end if;
  -- Les réglages sont lus sans contrôle de permission (appel interne).
  s := private.declaration_alert_defaults();
  declare k text; saved jsonb := coalesce(private.setting('alertes_declarations'), '{}'::jsonb);
  begin
    for k in select jsonb_object_keys(s -> 'regles') loop
      s := jsonb_set(s, array['regles', k], (s -> 'regles' -> k) || coalesce(saved -> 'regles' -> k, '{}'::jsonb));
    end loop;
    s := s || (saved - 'regles');
  end;

  -- On repart de zéro pour les alertes non classées ; celles classées sont conservées.
  delete from public.declaration_alerts where declaration_id = p_id and resolved_at is null;

  -- Historique : dernières déclarations actives des semaines précédentes.
  select avg(x.ca), count(*) into v_avg, v_n from (
    select t.ca from public.tax_declarations t where t.company_id = d.company_id and t.period < d.period
      and t.status in ('submitted', 'validated') and not t.no_activity and t.office is null
    order by t.period desc limit (s ->> 'semaines')::int) x;
  select count(*), coalesce(sum(weekly_salary), 0) into v_reg_count, v_reg_masse
  from public.company_employees where company_id = d.company_id and left_at is null
    and (hired_at is null or hired_at <= private.period_monday(d.period) + 6);
  select coalesce(sum(amount), 0) into v_reg_charges from public.company_charges where company_id = d.company_id and period = d.period and cancelled_at is null;
  select exists (select 1 from public.company_charges where company_id = d.company_id) into v_uses_register;

  -- 1. « Sans activité » alors que des charges ou des salariés payés figurent au registre.
  r := s -> 'regles' -> 'sans_activite_incoherente';
  if (r ->> 'actif')::boolean and d.no_activity and (v_reg_charges > 0 or v_reg_masse > 0) then
    insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
    values (d.id, d.company_id, d.period, 'sans_activite_incoherente', (r ->> 'niveau')::int,
      'Déclarée « sans activité » alors que le registre montre ' || private.euro(v_reg_charges) || ' de charges et ' || private.euro(v_reg_masse) || ' de salaires hebdomadaires.',
      jsonb_build_object('charges_registre', v_reg_charges, 'salaires_registre', v_reg_masse))
    on conflict do nothing;
  end if;

  -- 2. Chiffre d'affaires nul ou négatif mais des salaires versés.
  r := s -> 'regles' -> 'ca_nul_salaires';
  if (r ->> 'actif')::boolean and not d.no_activity and d.ca <= 0 and d.masse > 0 then
    insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
    values (d.id, d.company_id, d.period, 'ca_nul_salaires', (r ->> 'niveau')::int,
      'Aucun chiffre d’affaires mais ' || private.euro(d.masse) || ' de salaires versés.', jsonb_build_object('ca', d.ca, 'masse', d.masse))
    on conflict do nothing;
  end if;

  -- 3. Masse salariale supérieure au chiffre d'affaires (en % du CA).
  if d.ca > 0 then
    v_pct := round(d.masse * 100.0 / d.ca);
    v_lvl := private.alert_level(s -> 'regles' -> 'masse_sup_ca', v_pct);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'masse_sup_ca', v_lvl, 'Salaires (' || private.euro(d.masse) || ') égaux à ' || v_pct || ' % du chiffre d’affaires (' || private.euro(d.ca) || ').',
        jsonb_build_object('pourcentage', v_pct)) on conflict do nothing;
    end if;
  -- 4. Charges supérieures au chiffre d'affaires.
    v_pct := round(d.charges * 100.0 / d.ca);
    v_lvl := private.alert_level(s -> 'regles' -> 'charges_sup_ca', v_pct);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'charges_sup_ca', v_lvl, 'Charges (' || private.euro(d.charges) || ') égales à ' || v_pct || ' % du chiffre d’affaires (' || private.euro(d.ca) || ').',
        jsonb_build_object('pourcentage', v_pct)) on conflict do nothing;
    end if;
  end if;

  -- 5 et 6. Variation brutale par rapport à la moyenne des semaines précédentes.
  if v_n > 0 and v_avg >= (s ->> 'caMin')::numeric and not d.no_activity then
    if d.ca < v_avg then
      v_pct := round((v_avg - d.ca) * 100.0 / v_avg);
      v_lvl := private.alert_level(s -> 'regles' -> 'baisse_ca', v_pct);
      if v_lvl > 0 then
        insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
        values (d.id, d.company_id, d.period, 'baisse_ca', v_lvl, 'Chiffre d’affaires en baisse de ' || v_pct || ' % par rapport à la moyenne des ' || v_n || ' dernière(s) semaine(s) (' || private.euro(round(v_avg)::bigint) || ').',
          jsonb_build_object('pourcentage', v_pct, 'moyenne', round(v_avg), 'semaines', v_n)) on conflict do nothing;
      end if;
    else
      v_pct := round((d.ca - v_avg) * 100.0 / v_avg);
      v_lvl := private.alert_level(s -> 'regles' -> 'hausse_ca', v_pct);
      if v_lvl > 0 then
        insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
        values (d.id, d.company_id, d.period, 'hausse_ca', v_lvl, 'Chiffre d’affaires en hausse de ' || v_pct || ' % par rapport à la moyenne des ' || v_n || ' dernière(s) semaine(s) (' || private.euro(round(v_avg)::bigint) || ').',
          jsonb_build_object('pourcentage', v_pct, 'moyenne', round(v_avg), 'semaines', v_n)) on conflict do nothing;
      end if;
    end if;
  end if;

  -- 7. Moins de salariés déclarés que de salariés inscrits au registre.
  if v_reg_count > d.nb_salaries and not d.no_activity then
    v_lvl := private.alert_level(s -> 'regles' -> 'salaries_manquants', v_reg_count - d.nb_salaries);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'salaries_manquants', v_lvl, (v_reg_count - d.nb_salaries) || ' salarié(s) inscrit(s) au registre non déclaré(s) (' || d.nb_salaries || ' déclaré(s) sur ' || v_reg_count || ').',
        jsonb_build_object('declares', d.nb_salaries, 'registre', v_reg_count)) on conflict do nothing;
    end if;
  end if;

  -- 8. Salaires déclarés inférieurs aux salaires du registre.
  if v_reg_masse > 0 and d.masse < v_reg_masse and not d.no_activity then
    v_pct := round((v_reg_masse - d.masse) * 100.0 / v_reg_masse);
    v_lvl := private.alert_level(s -> 'regles' -> 'masse_inferieure_registre', v_pct);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'masse_inferieure_registre', v_lvl, 'Salaires déclarés (' || private.euro(d.masse) || ') inférieurs de ' || v_pct || ' % à ceux du registre (' || private.euro(v_reg_masse) || ').',
        jsonb_build_object('pourcentage', v_pct, 'registre', v_reg_masse)) on conflict do nothing;
    end if;
  end if;

  -- 9. Charges déclarées différentes des charges saisies dans le registre de la semaine.
  if v_uses_register and not d.no_activity and greatest(d.charges, v_reg_charges) > 0 and d.charges <> v_reg_charges then
    v_pct := round(abs(d.charges - v_reg_charges) * 100.0 / greatest(d.charges, v_reg_charges));
    v_lvl := private.alert_level(s -> 'regles' -> 'charges_ecart_registre', v_pct);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'charges_ecart_registre', v_lvl, 'Charges déclarées (' || private.euro(d.charges) || ') différentes des charges du registre (' || private.euro(v_reg_charges) || ') : écart de ' || v_pct || ' %.',
        jsonb_build_object('pourcentage', v_pct, 'registre', v_reg_charges)) on conflict do nothing;
    end if;
  end if;

  -- 10. Solde du compte : la hausse ne peut pas dépasser ce que l'entreprise a encaissé.
  if d.account_balance is not null then
    select t.account_balance into v_prev_bal from public.tax_declarations t
    where t.company_id = d.company_id and t.period < d.period and t.status in ('submitted', 'validated') and t.account_balance is not null
    order by t.period desc limit 1;
    if v_prev_bal is not null and d.account_balance - v_prev_bal > greatest(d.ca, 0) + (s ->> 'caMin')::bigint then
      v_pct := case when d.ca > 0 then round((d.account_balance - v_prev_bal) * 100.0 / d.ca) else 999 end;
      v_lvl := private.alert_level(s -> 'regles' -> 'solde_incoherent', v_pct);
      if v_lvl > 0 then
        insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
        values (d.id, d.company_id, d.period, 'solde_incoherent', v_lvl, 'Le solde du compte a augmenté de ' || private.euro(d.account_balance - v_prev_bal) || ' pour un chiffre d’affaires de ' || private.euro(d.ca) || ' : revenus non déclarés ?',
          jsonb_build_object('hausse', d.account_balance - v_prev_bal, 'solde_precedent', v_prev_bal)) on conflict do nothing;
      end if;
    end if;
  end if;

  -- 11. Même chiffre d'affaires plusieurs semaines de suite.
  r := s -> 'regles' -> 'ca_repetitif';
  if (r ->> 'actif')::boolean and d.ca <> 0 then
    select count(*) into v_same from (select t.ca from public.tax_declarations t where t.company_id = d.company_id and t.period < d.period
      and t.status in ('submitted', 'validated') order by t.period desc limit greatest(coalesce((r ->> 'nombre')::int, 3) - 1, 1)) x where x.ca = d.ca;
    if v_same >= greatest(coalesce((r ->> 'nombre')::int, 3) - 1, 1) then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'ca_repetitif', (r ->> 'niveau')::int, 'Chiffre d’affaires identique (' || private.euro(d.ca) || ') ' || (v_same + 1) || ' semaines de suite.',
        jsonb_build_object('semaines', v_same + 1)) on conflict do nothing;
    end if;
  end if;

  -- 12. Rectificative qui fait baisser le chiffre d'affaires.
  if d.supersedes_id is not null then
    select * into v_prev from public.tax_declarations where id = d.supersedes_id;
    if v_prev.ca > 0 and d.ca < v_prev.ca then
      v_pct := round((v_prev.ca - d.ca) * 100.0 / v_prev.ca);
      v_lvl := private.alert_level(s -> 'regles' -> 'rectif_baisse', v_pct);
      if v_lvl > 0 then
        insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
        values (d.id, d.company_id, d.period, 'rectif_baisse', v_lvl, 'Rectificative : chiffre d’affaires ramené de ' || private.euro(v_prev.ca) || ' à ' || private.euro(d.ca) || ' (−' || v_pct || ' %).',
          jsonb_build_object('pourcentage', v_pct, 'avant', v_prev.ca)) on conflict do nothing;
      end if;
    end if;
  end if;

  -- 13. Retards répétés sur les 8 dernières semaines (celle-ci comprise).
  if d.late then
    select count(distinct t.period) into v_late from public.tax_declarations t where t.company_id = d.company_id and t.late
      and t.period > private.period_add(d.period, -8) and t.period <= d.period and t.status <> 'rejected';
    v_lvl := private.alert_level(s -> 'regles' -> 'retards_repetes', v_late);
    if v_lvl > 0 then
      insert into public.declaration_alerts(declaration_id, company_id, period, code, level, message, details)
      values (d.id, d.company_id, d.period, 'retards_repetes', v_lvl, v_late || ' déclarations en retard sur les 8 dernières semaines.', jsonb_build_object('retards', v_late)) on conflict do nothing;
    end if;
  end if;

  select coalesce(max(level), 0) into v_max from public.declaration_alerts where declaration_id = p_id and resolved_at is null;
  return v_max;
end $$;

-- -----------------------------------------------------------------------------
-- Contrôle au dépôt + notification selon le niveau
-- -----------------------------------------------------------------------------
create or replace function private.ev_declaration_check() returns trigger language plpgsql security definer set search_path = '' as $$
declare v_max int; v_notify int; v_name text; v_list text;
begin
  begin
    v_max := private.declaration_check(new.id);
  exception when others then
    raise warning 'Contrôle de la déclaration % impossible : %', new.id, sqlerrm;
    return null;
  end;
  if v_max = 0 or new.legacy_id is not null then return null; end if;
  v_notify := coalesce((private.setting('alertes_declarations') ->> 'notifier')::int, 3);
  if v_max < v_notify then return null; end if;
  select name into v_name from public.companies where id = new.company_id;
  select string_agg(message, E'\n' order by level desc) into v_list from public.declaration_alerts where declaration_id = new.id and resolved_at is null and level >= v_notify;
  perform private.notify_perm('finance.declarations', 'fiscalite',
    (case v_max when 3 then 'Alerte grave' when 2 then 'Alerte' else 'Information' end) || ' : déclaration ' || v_name || ' (' || new.period || ')',
    v_list, '/fiscalite/declarations/' || new.id, case when v_max = 3 then 'high' else 'normal' end, 'tax_declarations', new.id::text, 'decl-alert-' || new.id);
  perform private.emit_event('declaration_alerte', 'decl-alert-' || new.id,
    jsonb_build_object('entreprise', v_name, 'periode', new.period, 'niveau', case v_max when 3 then 'GRAVE' when 2 then 'attention' else 'information' end,
      'alertes', v_list, 'message', 'Alerte sur la déclaration de ' || v_name), null, null, '/fiscalite/declarations/' || new.id);
  return null;
end $$;
create trigger ev_declaration_check after insert on public.tax_declarations for each row execute function private.ev_declaration_check();

insert into public.notification_events(code, category, label, description, variables, default_template, enabled, mention_mode, sort_order) values
 ('declaration_alerte', 'Finances publiques', 'Alerte sur une déclaration', 'Quand une déclaration présente une incohérence au niveau choisi dans Finances publiques → Alertes des déclarations.',
  '{entreprise,periode,niveau,alertes,lien}', '{mention} Alerte **{niveau}** sur la déclaration de **{entreprise}** ({periode}) :\n{alertes}\n{lien}', false, 'aucune', 31)
on conflict (code) do nothing;

-- -----------------------------------------------------------------------------
-- Actions des agents
-- -----------------------------------------------------------------------------
create or replace function public.declaration_alert_resolve(p_id uuid, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform private.require_perm('finance.declarations');
  if coalesce(trim(p_note), '') = '' then raise exception 'Expliquez pourquoi l’alerte est classée' using errcode = '22023'; end if;
  update public.declaration_alerts set resolved_at = now(), resolved_by_name = private.actor_name(), resolution_note = trim(p_note)
  where id = p_id and resolved_at is null;
  if not found then raise exception 'Alerte introuvable ou déjà classée' using errcode = 'P0002'; end if;
  perform private.audit('declaration_alert_resolve', 'declaration_alerts', p_id::text, null, null, 'fiscalite', p_note);
end $$;

-- Recalcul après un changement de réglage (déclarations en attente, ou d'une semaine donnée).
create or replace function public.declaration_alerts_recheck(p_period text default null)
returns int language plpgsql security definer set search_path = '' as $$
declare d uuid; n int := 0;
begin
  if not private.has_any_perm(array['finance.rules', 'finance.declarations']) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  for d in select id from public.tax_declarations
           where status in ('submitted', 'validated') and (case when p_period is null then status = 'submitted' else period = p_period end) loop
    perform private.declaration_check(d); n := n + 1;
  end loop;
  perform private.audit('declaration_alerts_recheck', 'declaration_alerts', coalesce(p_period, 'en_attente'), null, jsonb_build_object('declarations', n), 'fiscalite');
  return n;
end $$;

grant select on public.declaration_alerts to authenticated;
grant execute on function public.declaration_alert_settings(), public.declaration_alert_settings_save(jsonb), public.declaration_alert_resolve(uuid, text),
  public.declaration_alerts_recheck(text) to authenticated;
