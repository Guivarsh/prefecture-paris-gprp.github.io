-- Consignes distinctes : celles de la Sécurité (measures) et celles du personnel de la Préfecture
-- (staff_measures, obligatoires quand toute la Préfecture est alertée). Le personnel hors Sécurité
-- ne voit que ses propres consignes.

alter table public.security_alerts add column if not exists staff_measures text[] not null default '{}';
drop function if exists public.security_alert_raise(text, text, text, text, jsonb, text[]);

-- p_individuals : [{description, signes, arme}] (vide si aucun individu).
create or replace function public.security_alert_raise(p_kind text, p_scope text, p_situation text, p_location text, p_individuals jsonb, p_measures text[], p_staff_measures text[])
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid; v_ref text; v_name text; v_ind jsonb := '[]'::jsonb; i jsonb; m text; v_measures text[] := '{}'; v_staff text[] := '{}'; r uuid; v_sec boolean; v_title text;
begin
  if not private.is_security_agent() then raise exception 'Réservé aux agents de la Sécurité' using errcode = '42501'; end if;
  if p_kind not in ('intrusion', 'individu_dangereux', 'arme', 'agression', 'colis_suspect', 'incendie', 'rassemblement', 'autre') then
    raise exception 'Type d''alerte inconnu' using errcode = '22023'; end if;
  if p_scope not in ('securite', 'prefecture') then raise exception 'Portée inconnue' using errcode = '22023'; end if;
  if coalesce(trim(p_situation), '') = '' then raise exception 'Décrivez ce qu''il se passe' using errcode = '22023'; end if;
  if length(p_situation) > 2000 then raise exception 'Description trop longue (2 000 caractères maximum)' using errcode = '22023'; end if;
  if p_individuals is not null and jsonb_typeof(p_individuals) <> 'array' then raise exception 'Individus invalides' using errcode = '22023'; end if;
  if jsonb_array_length(coalesce(p_individuals, '[]'::jsonb)) > 10 then raise exception '10 individus maximum' using errcode = '22023'; end if;
  for i in select * from jsonb_array_elements(coalesce(p_individuals, '[]'::jsonb)) loop
    if coalesce(trim(i ->> 'description'), '') = '' then raise exception 'Décrivez chaque individu' using errcode = '22023'; end if;
    if length(i ->> 'description') > 500 or length(coalesce(i ->> 'signes', '')) > 500 then raise exception 'Description d''individu trop longue (500 caractères)' using errcode = '22023'; end if;
    v_ind := v_ind || jsonb_build_array(jsonb_build_object('description', trim(i ->> 'description'),
      'signes', nullif(trim(coalesce(i ->> 'signes', '')), ''), 'arme', coalesce((i ->> 'arme')::boolean, false)));
  end loop;
  foreach m in array coalesce(p_measures, '{}') loop
    if trim(m) <> '' then
      if length(m) > 200 then raise exception 'Mesure trop longue (200 caractères)' using errcode = '22023'; end if;
      v_measures := v_measures || trim(m);
    end if;
  end loop;
  if cardinality(v_measures) = 0 then raise exception 'Indiquez au moins une mesure à respecter' using errcode = '22023'; end if;
  if cardinality(v_measures) > 15 then raise exception '15 mesures maximum' using errcode = '22023'; end if;
  if p_scope = 'prefecture' then
    foreach m in array coalesce(p_staff_measures, '{}') loop
      if trim(m) <> '' then
        if length(m) > 200 then raise exception 'Consigne trop longue (200 caractères)' using errcode = '22023'; end if;
        v_staff := v_staff || trim(m);
      end if;
    end loop;
    if cardinality(v_staff) = 0 then raise exception 'Indiquez au moins une consigne pour le personnel de la Préfecture' using errcode = '22023'; end if;
    if cardinality(v_staff) > 15 then raise exception '15 consignes maximum pour le personnel' using errcode = '22023'; end if;
  end if;

  select coalesce(rp_name, discord_username) into v_name from public.profiles where id = auth.uid();
  v_ref := 'AL-' || to_char(now() at time zone 'Europe/Paris', 'YYYYMMDD') || '-' ||
    lpad((select count(*) + 1 from public.security_alerts where raised_at >= date_trunc('day', now() at time zone 'Europe/Paris') at time zone 'Europe/Paris')::text, 3, '0');
  insert into public.security_alerts(ref, kind, scope, situation, location, individuals, measures, staff_measures, raised_by, raised_by_name)
  values (v_ref, p_kind, p_scope, trim(p_situation), nullif(trim(coalesce(p_location, '')), ''), v_ind, v_measures, v_staff, auth.uid(), v_name)
  returning id into v_id;

  v_title := '🚨 ALERTE — ' || private.alert_kind_label(p_kind) || coalesce(' · ' || nullif(trim(coalesce(p_location, '')), ''), '');
  for r, v_sec in
    select p.id, p.id in (select * from private.holders_of('security.visitors') union select * from private.holders_of('security.watchlist'))
    from public.profiles p where p.status = 'approved'
  loop
    if v_sec then
      perform private.notify(r, 'securite', v_title, left(trim(p_situation), 300), '/securite/alerte', 'urgent', 'security_alerts', v_id::text, 'alerte-' || v_id);
    elsif p_scope = 'prefecture' then
      perform private.notify(r, 'securite', v_title, 'Consigne : ' || v_staff[1] || case when cardinality(v_staff) > 1 then ' (+' || (cardinality(v_staff) - 1) || ' autres sur le site)' else '' end,
        '/securite/alerte', 'urgent', 'security_alerts', v_id::text, 'alerte-' || v_id);
    end if;
  end loop;
  perform private.emit_event('alerte_generale', 'alerte-generale-' || v_id,
    jsonb_build_object('type', private.alert_kind_label(p_kind), 'lieu', coalesce(nullif(trim(coalesce(p_location, '')), ''), 'lieu non précisé'),
      'portee', case p_scope when 'prefecture' then 'toute la Préfecture' else 'Sécurité' end,
      'message', v_title), null, null, '/securite/alerte');
  perform private.audit('security_alert_raise', 'security_alerts', v_id::text, null,
    jsonb_build_object('ref', v_ref, 'kind', p_kind, 'scope', p_scope), 'securite');
  return v_id;
end $$;


revoke all on function public.security_alert_raise(text, text, text, text, jsonb, text[], text[]) from public, anon;
grant execute on function public.security_alert_raise(text, text, text, text, jsonb, text[], text[]) to authenticated;
