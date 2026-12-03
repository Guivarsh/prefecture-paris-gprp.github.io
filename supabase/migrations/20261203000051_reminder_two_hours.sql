-- Rappel de déclaration : envoyé 2 heures avant l'échéance (réglable : rappelEcheance.heuresAvant),
-- au lieu de la veille à 18h.

create or replace function public.fiscal_tick(p_now timestamptz default now())
returns jsonb language plpgsql security definer
set search_path = '' as $$
declare
  r public.tax_rule_versions := private.current_tax_rules();
  v_period text; v_deadline timestamptz; v_open timestamptz; v_reminder timestamptz; v_hour int;
  c record; n_open int := 0; n_remind int := 0; n_missing int := 0;
begin
  if r.id is null then return jsonb_build_object('skipped', 'aucune règle fiscale'); end if;
  -- Période à déclarer = semaine précédente (Europe/Paris)
  v_period := private.period_add(private.period_of(p_now), -1);
  v_open := (private.period_monday(v_period) + 7)::timestamp at time zone 'Europe/Paris';
  v_deadline := private.period_deadline(v_period, (r.params ->> 'delaiJours')::int);
  -- Rappel N heures avant l'échéance (2 h par défaut, soit 22h00 pour une échéance à 23h59).
  v_hour := greatest(1, least(48, coalesce((r.params -> 'rappelEcheance' ->> 'heuresAvant')::int, 2)));
  v_reminder := v_deadline - make_interval(hours => v_hour);

  for c in
    select co.id, co.name from public.companies co
    where co.active
      and coalesce(co.activity_start_period, private.period_of(co.created_at)) <= v_period
      and v_period >= coalesce(r.params ->> 'debutSuivi', '0000-S00')
      -- Pas de rappel pour une entreprise frappée d'une fermeture active
      and not exists (select 1 from public.company_sanctions s where s.company_id = co.id and s.kind = 'fermeture' and s.status in ('active', 'contestee'))
  loop
    if exists (select 1 from public.tax_declarations d where d.company_id = c.id and d.period = v_period and d.status in ('submitted', 'validated')) then
      continue;
    end if;
    -- Semaine dispensée par les Finances publiques : ni rappel, ni « manquante ».
    if exists (select 1 from public.company_period_waivers w where w.company_id = c.id and w.period = v_period and w.revoked_at is null) then
      continue;
    end if;
    if p_now >= v_open and p_now < v_deadline then
      perform private.enqueue_discord('periode_ouverte', 'open-' || c.id || '-' || v_period, c.id,
        'La période de déclaration ' || v_period || ' est ouverte jusqu''au ' ||
        to_char(v_deadline at time zone 'Europe/Paris' - interval '1 minute', 'DD/MM/YYYY à HH24"h"MI') || ' (heure de Paris).', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Période ' || v_period || ' ouverte à la déclaration', '/entreprise/' || c.id, 'normal', 'open-' || v_period);
      n_open := n_open + 1;
    end if;
    if coalesce((r.params -> 'rappelEcheance' ->> 'actif')::boolean, true) and p_now >= v_reminder and p_now < v_deadline then
      perform private.reminder_notice(c.id, v_period, v_deadline, r.params, 'remind-' || c.id || '-' || v_period,
        'Rappel : plus que ' || v_hour || ' h pour déposer la déclaration ' || v_period || ' (échéance '
          || to_char(v_deadline at time zone 'Europe/Paris' - interval '1 minute', 'DD/MM/YYYY à HH24"h"MI') || ', heure de Paris).');
      perform private.notify_company(c.id, 'fiscalite', 'Rappel : échéance de déclaration ' || v_period, '/entreprise/' || c.id, 'high', 'remind-' || v_period);
      n_remind := n_remind + 1;
    end if;
    if p_now >= v_deadline then
      perform private.enqueue_discord('declaration_manquante', 'missing-' || c.id || '-' || v_period, c.id,
        'La déclaration ' || v_period || ' n''a pas été déposée dans le délai. Un dépôt tardif entraîne la majoration prévue.', '/entreprise/' || c.id);
      perform private.notify_company(c.id, 'fiscalite', 'Déclaration ' || v_period || ' manquante', '/entreprise/' || c.id, 'urgent', 'missing-' || v_period);
      perform private.notify_perm('finance.declarations', 'fiscalite', 'Déclaration manquante : ' || c.name || ' (' || v_period || ')',
        null, '/entreprise/' || c.id, 'normal', 'companies', c.id::text, 'missing-' || c.id || '-' || v_period);
      n_missing := n_missing + 1;
    end if;
  end loop;
  return jsonb_build_object('period', v_period, 'opened', n_open, 'reminded', n_remind, 'missing', n_missing);
end $$;
