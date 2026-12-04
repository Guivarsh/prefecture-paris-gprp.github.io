-- =============================================================================
-- Dispositif créé depuis un modèle : services ajoutés hors suggestions
-- -----------------------------------------------------------------------------
-- Le formulaire présente une seule liste de services regroupés par catégorie
-- (routes, forces de sécurité intérieure, secours, autorité publique). Un
-- service coché sans correspondre à un service suggéré par le modèle est
-- transmis avec une clé vide : il est ajouté comme service facultatif.
-- =============================================================================

create or replace function public.crise_dispositif_from_modele(p_modele uuid, p jsonb, p_services jsonb, p_missions jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare m public.crise_modeles; v_id uuid; it jsonb; v_acc uuid; v_key text; svc jsonb; a record; c jsonb; n_m int := 0; v_name text;
begin
  if not private.crise_manager() then raise exception 'Permission refusée : crise.manage' using errcode = '42501'; end if;
  select * into m from public.crise_modeles where id = p_modele;
  if m.id is null or not m.active then raise exception 'Modèle introuvable ou archivé' using errcode = 'P0002'; end if;
  if jsonb_typeof(coalesce(p_services, '[]')) <> 'array' or jsonb_array_length(coalesce(p_services, '[]')) > 40 then
    raise exception 'Services : liste invalide' using errcode = '22023';
  end if;
  c := private.crise_modele_check(jsonb_build_object('services', m.services, 'missions', coalesce(p_missions, '[]'::jsonb)));
  v_id := public.crise_dispositif_save(null, jsonb_strip_nulls(jsonb_build_object('name', m.name, 'type', m.type, 'subcategory', m.subcategory,
    'description', m.description, 'objective', m.objective, 'nature', m.nature, 'gravity', m.gravity, 'priority', m.priority,
    'trigger_conditions', m.trigger_conditions, 'closure_conditions', m.closure_conditions, 'consignes', m.consignes, 'specific', m.specific))
    || coalesce(p, '{}'::jsonb) || jsonb_build_object('category', m.category, 'famille', m.famille));
  update public.crise_dispositifs set modele_id = m.id, modele_version = m.version, modele_snapshot = to_jsonb(m) where id = v_id;
  for it in select * from jsonb_array_elements(coalesce(p_services, '[]')) loop
    v_key := lower(coalesce(it ->> 'key', ''));
    begin v_acc := (it ->> 'account_id')::uuid; exception when others then raise exception 'Service invalide' using errcode = '22023'; end;
    -- Clé vide : service ajouté hors des suggestions du modèle (facultatif, sans consigne).
    if v_key = '' then svc := '{}'::jsonb;
    else
      svc := null;
      select x into svc from jsonb_array_elements(m.services) x where x ->> 'key' = v_key;
      if svc is null then raise exception 'Service absent du modèle : %', v_key using errcode = '22023'; end if;
    end if;
    select b.id, b.name into a from public.budget_accounts b where b.id = v_acc and b.active and b.kind = 'service';
    if a.id is null then raise exception 'Service inconnu ou désactivé' using errcode = '22023'; end if;
    if exists (select 1 from public.crise_services where dispositif_id = v_id and account_id = a.id) then
      update public.crise_services set required = required or coalesce((svc ->> 'required')::boolean, false),
        instructions = concat_ws(E'\n\n', instructions, nullif(svc ->> 'instructions', '')) where dispositif_id = v_id and account_id = a.id;
    else
      insert into public.crise_services(dispositif_id, account_id, account_name, added_by_name, required, modele_key, instructions)
      values (v_id, a.id, a.name, private.actor_name(), coalesce((svc ->> 'required')::boolean, false), nullif(v_key, ''), nullif(svc ->> 'instructions', ''));
      perform private.crise_log(v_id, a.id, 'service_ajout', 'Service ajouté : ' || a.name || case when (svc ->> 'required')::boolean then ' (obligatoire)' else '' end);
    end if;
  end loop;
  for it in select * from jsonb_array_elements(c -> 'missions') loop
    for a in select distinct (x ->> 'account_id')::uuid as account_id from jsonb_array_elements(coalesce(p_services, '[]')) x where lower(x ->> 'key') = it ->> 'service' loop
      perform public.crise_mission_save(null, v_id, a.account_id, it);
      n_m := n_m + 1;
    end loop;
  end loop;
  select name into v_name from public.crise_dispositifs where id = v_id;
  perform private.crise_log(v_id, null, 'modele', 'Créé à partir du modèle « ' || m.name || ' » (version ' || m.version || ')',
    jsonb_build_object('modele', m.id, 'code', m.code, 'version', m.version, 'missions', n_m));
  return v_id;
end $$;

