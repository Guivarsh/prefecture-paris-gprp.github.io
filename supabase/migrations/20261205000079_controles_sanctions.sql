-- =============================================================================
-- 0079 — Clôture d'un contrôle fiscal : sanctions au choix.
-- Conforme : aucun montant. Redressement : montant obligatoire. Sanction : une ou
-- plusieurs sanctions (amende avec montant, avertissement, fermeture administrative
-- avec date de fin facultative, autre), redressement facultatif en plus.
-- Chaque sanction est inscrite dans les sanctions de l'entreprise ; une amende est
-- aussi ajoutée aux pénalités à payer, comme le redressement.
-- =============================================================================

alter table public.tax_controls add column if not exists sanctions jsonb not null default '[]'::jsonb;

drop function if exists public.tax_control_close(uuid, text, text, bigint);
create or replace function public.tax_control_close(p_id uuid, p_conclusion text, p_findings text, p_adjustment bigint, p_sanctions jsonb default '[]'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; v_pen uuid; s jsonb; v_kind text; v_amount bigint; v_ends timestamptz; v_label text; v_sid uuid;
  v_out jsonb := '[]'::jsonb; v_adj bigint; v_name text; v_reason text;
begin
  perform private.require_perm('finance.controls');
  select * into t from public.tax_controls where id = p_id for update;
  if t.id is null or t.status = 'clos' then raise exception 'Contrôle introuvable ou déjà clos' using errcode = 'P0002'; end if;
  if p_conclusion not in ('conforme', 'redressement', 'sanction') then raise exception 'Conclusion invalide' using errcode = '22023'; end if;
  if coalesce(trim(p_findings), '') = '' then raise exception 'Rapport de contrôle obligatoire' using errcode = '22023'; end if;
  v_adj := case when p_conclusion = 'conforme' then null else nullif(coalesce(p_adjustment, 0), 0) end;
  if v_adj is not null and v_adj < 0 then raise exception 'Montant du redressement invalide' using errcode = '22023'; end if;
  if p_conclusion = 'redressement' and v_adj is null then raise exception 'Montant du redressement obligatoire' using errcode = '22023'; end if;
  if p_conclusion = 'sanction' and jsonb_array_length(coalesce(p_sanctions, '[]'::jsonb)) = 0 then
    raise exception 'Choisissez au moins une sanction' using errcode = '22023';
  end if;
  select name into v_name from public.companies where id = t.company_id;

  if v_adj is not null then
    insert into public.company_penalties(company_id, kind, amount, reason, created_by)
    values (t.company_id, 'redressement', v_adj, 'Redressement — contrôle fiscal ' || t.ref, auth.uid()) returning id into v_pen;
  end if;

  if p_conclusion = 'sanction' then
    for s in select * from jsonb_array_elements(p_sanctions) loop
      v_kind := s ->> 'kind';
      if v_kind not in ('amende', 'avertissement', 'fermeture', 'autre') then raise exception 'Sanction invalide' using errcode = '22023'; end if;
      if exists (select 1 from jsonb_array_elements(v_out) x where x ->> 'kind' = v_kind) then raise exception 'Sanction en double' using errcode = '22023'; end if;
      v_amount := case when v_kind = 'amende' then nullif(s ->> 'amount', '')::bigint end;
      if v_kind = 'amende' and coalesce(v_amount, 0) <= 0 then raise exception 'Montant de l''amende obligatoire' using errcode = '22023'; end if;
      v_ends := case when v_kind = 'fermeture' then nullif(s ->> 'ends_at', '')::timestamptz end;
      if v_ends is not null and v_ends <= now() then raise exception 'La fin de la fermeture doit être dans le futur' using errcode = '22023'; end if;
      v_label := nullif(trim(coalesce(s ->> 'label', '')), '');
      if v_kind = 'autre' and v_label is null then raise exception 'Précisez la sanction « Autre »' using errcode = '22023'; end if;
      v_reason := coalesce(v_label || ' — ', '') || 'Contrôle fiscal ' || t.ref;
      insert into public.company_sanctions(ref, company_id, kind, reason, decided_on, authority, amount, starts_at, ends_at, created_by)
      values (private.new_ref('SE'), t.company_id, v_kind, v_reason, current_date, 'Finances publiques', v_amount,
        case when v_kind = 'fermeture' then now() end, v_ends, auth.uid()) returning id into v_sid;
      insert into public.company_sanction_events(sanction_id, action, to_status, note, actor_id) values (v_sid, 'creation', 'active', v_reason, auth.uid());
      if v_kind = 'amende' then
        insert into public.company_penalties(company_id, kind, amount, reason, created_by)
        values (t.company_id, 'amende', v_amount, 'Amende — contrôle fiscal ' || t.ref, auth.uid());
      end if;
      if v_kind = 'fermeture' then
        perform private.enqueue_discord('fermeture', 'sanction-' || v_sid, t.company_id,
          'Une fermeture administrative a été prononcée à l''encontre de ' || v_name || ' à la suite du contrôle fiscal ' || t.ref || '. Consultez votre espace entreprise.',
          '/entreprise/' || t.company_id);
      end if;
      v_out := v_out || jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('kind', v_kind, 'amount', v_amount, 'ends_at', v_ends, 'label', v_label, 'sanction_id', v_sid)));
    end loop;
  end if;

  update public.tax_controls set status = 'clos', conclusion = p_conclusion, findings = trim(p_findings), adjustment = v_adj,
    penalty_id = v_pen, sanctions = v_out, closed_at = now() where id = p_id;
  perform private.notify_company(t.company_id, 'fiscalite', 'Contrôle fiscal ' || t.ref || ' clos : ' || case p_conclusion when 'conforme' then 'situation conforme'
    when 'redressement' then 'redressement de ' || private.euro(v_adj) else 'sanction' || case when jsonb_array_length(v_out) > 1 then 's' else '' end end,
    '/entreprise/' || t.company_id || '?onglet=controles', 'high', 'ctrl-close-' || t.id);
  perform private.control_notice(t.id, 'cloture', 'ctrl-close-' || t.id);
  perform private.audit('tax_control_close', 'tax_controls', p_id::text, null,
    jsonb_build_object('conclusion', p_conclusion, 'adjustment', v_adj, 'sanctions', v_out), 'fiscalite');
end $$;
revoke all on function public.tax_control_close(uuid, text, text, bigint, jsonb) from public, anon;
grant execute on function public.tax_control_close(uuid, text, text, bigint, jsonb) to authenticated;

-- Image de conclusion : liste des sanctions.
create or replace function private.control_notice(p_control uuid, p_stage text, p_key text)
returns void language plpgsql security definer set search_path = '' as $$
declare t public.tax_controls; c public.companies; e public.notification_events; v_code text; v_msg text; v_list text;
begin
  select * into t from public.tax_controls where id = p_control;
  if t.id is null then return; end if;
  select * into c from public.companies where id = t.company_id;
  select string_agg(case x ->> 'kind' when 'amende' then 'amende de ' || private.euro((x ->> 'amount')::bigint)
      when 'avertissement' then 'avertissement'
      when 'fermeture' then 'fermeture administrative' || coalesce(' jusqu''au ' || to_char((x ->> 'ends_at')::timestamptz at time zone 'Europe/Paris', 'DD/MM/YYYY'), '')
      else lower(coalesce(x ->> 'label', 'autre sanction')) end, ', ')
    into v_list from jsonb_array_elements(t.sanctions) x;
  v_code := case p_stage when 'ouverture' then 'controle_ouvert' when 'convocation' then 'controle_convocation' else 'controle_clos' end;
  v_msg := case p_stage
    when 'ouverture' then 'Les Finances publiques ouvrent un contrôle fiscal de votre entreprise (' || t.ref || '). Une convocation suivra : préparez vos justificatifs.'
    when 'convocation' then 'Contrôle fiscal ' || t.ref || ' : convocation le ' || to_char(t.convocation_at at time zone 'Europe/Paris', 'DD/MM/YYYY à HH24"h"MI')
      || coalesce(' — ' || t.convocation_place, '') || ' (heure de Paris). Munissez-vous de vos justificatifs.'
    else 'Contrôle fiscal ' || t.ref || ' clos : ' || case t.conclusion when 'conforme' then 'situation conforme.'
      when 'redressement' then 'redressement de ' || private.euro(t.adjustment) || ' à régler.'
      else 'sanction' || case when jsonb_array_length(t.sanctions) > 1 then 's' else '' end || ' : ' || coalesce(v_list, '—')
        || coalesce(', redressement de ' || private.euro(t.adjustment), '') || '.' end end;
  select * into e from public.notification_events where code = v_code;
  if e.code is not null and not e.enabled then return; end if;
  if e.mention_mode = 'role' then
    perform private.enqueue_discord(v_code, p_key, t.company_id, v_msg, '/entreprise/' || t.company_id || '?onglet=controles');
    return;
  end if;
  if exists (select 1 from public.company_notices where outbox_key = p_key) or exists (select 1 from public.discord_outbox where idempotency_key = p_key) then return; end if;
  insert into public.company_notices(kind, ref, company_id, outbox_key, message, data)
  values ('controle', t.ref, t.company_id, p_key, v_msg, jsonb_build_object(
    'kind', 'controle', 'stage', p_stage, 'ref', t.ref, 'controlRef', t.ref, 'company', c.name, 'issuedAt', now(), 'openedAt', t.opened_at,
    'origin', t.origin, 'reason', t.reason, 'periods', t.periods, 'controller', t.controller_name,
    'convocationAt', t.convocation_at, 'convocationPlace', t.convocation_place,
    'conclusion', t.conclusion, 'adjustment', t.adjustment, 'findings', case when p_stage = 'cloture' then t.findings end,
    'sanctions', case when p_stage = 'cloture' then t.sanctions else '[]'::jsonb end));
end $$;

-- Espace entreprise : les sanctions apparaissent avec la conclusion.
drop function if exists public.company_controls(uuid);
create or replace function public.company_controls(p_company uuid)
returns table(id uuid, ref text, status text, convocation_at timestamptz, convocation_place text, conclusion text, adjustment bigint, findings text,
  opened_at timestamptz, closed_at timestamptz, sanctions jsonb)
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (private.has_company_access(p_company) or private.has_any_perm(array['finance.read', 'finance.controls'])) then raise exception 'Permission refusée' using errcode = '42501'; end if;
  return query select t.id, t.ref, t.status, t.convocation_at, t.convocation_place, t.conclusion, t.adjustment,
    case when t.status = 'clos' then t.findings end, t.opened_at, t.closed_at, case when t.status = 'clos' then t.sanctions else '[]'::jsonb end
  from public.tax_controls t where t.company_id = p_company order by t.opened_at desc;
end $$;
revoke all on function public.company_controls(uuid) from public, anon;
grant execute on function public.company_controls(uuid) to authenticated;
