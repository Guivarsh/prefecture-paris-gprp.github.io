-- =============================================================================
-- 0026 — Contrat de travail à balises : date de signature prévue (balise
-- {{datesignature}}), pré-remplie au jour même et modifiable dans le formulaire.
-- =============================================================================
create or replace function private.validate_contract_data(d jsonb)
returns jsonb language plpgsql immutable as $$
declare k text; allowed text[] := array['nom', 'type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires',
  'priseFonctions', 'fin', 'adresse', 'naissance', 'discordId', 'email', 'telephone', 'byNom', 'objet', 'dateSignature'];
begin
  for k in select jsonb_object_keys(d) loop
    if not (k = any(allowed) or k ~ '^x_[a-z0-9_]{1,40}$') then raise exception 'Champ de contrat inconnu : %', k using errcode = '22023'; end if;
    if k ~ '^x_' and length(d ->> k) > 2000 then raise exception 'Valeur trop longue : %', k using errcode = '22023'; end if;
  end loop;
  if coalesce(trim(d ->> 'nom'), '') = '' or coalesce(trim(d ->> 'poste'), '') = '' or coalesce(trim(d ->> 'type'), '') = '' then
    raise exception 'Nom, poste et type de contrat sont obligatoires' using errcode = '22023';
  end if;
  if d ? 'taux' and (d ->> 'taux') is not null and (d ->> 'taux')::numeric < 0 then raise exception 'Taux invalide' using errcode = '22023'; end if;
  if d ? 'heures' and (d ->> 'heures') is not null and ((d ->> 'heures')::numeric < 0 or (d ->> 'heures')::numeric > 168) then
    raise exception 'Nombre d''heures invalide' using errcode = '22023';
  end if;
  return d;
end $$;

create or replace function private.contract_source_keys()
returns text[] language sql immutable as $$
  select array['nom', 'naissance', 'adresse', 'discordId', 'email', 'telephone', 'type', 'poste', 'service', 'superieur', 'taux', 'heures',
    'essai', 'horaires', 'priseFonctions', 'fin', 'objet', 'dateSignature', 'denomination', 'representant', 'qualite', 'fonction', 'byNom', 'lieu', 'ville',
    'duree', 'versement', 'equipements', 'exemplaires', 'renouvellement', 'ref', 'version', 'titre', 'empreinte',
    'signatureAgent', 'dateSignatureAgent', 'signaturePrefecture', 'qualiteSignataire', 'dateSignaturePrefecture']
$$;

create or replace function private.validate_file_mapping(p_tags text[], p_mapping jsonb, p_defaults jsonb)
returns void language plpgsql immutable as $$
declare k text; e jsonb; editable text[] := array['type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires', 'priseFonctions', 'fin', 'objet', 'dateSignature'];
  saisies text[] := '{}';
begin
  if jsonb_typeof(p_mapping) <> 'object' then raise exception 'Correspondance invalide' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_mapping) loop
    if not k = any(p_tags) then raise exception 'Balise absente du document : %', k using errcode = '22023'; end if;
    case e ->> 'source'
      when 'champ' then if not (e ->> 'key') = any(private.contract_source_keys()) then raise exception 'Information inconnue pour %', k using errcode = '22023'; end if;
      when 'saisie' then
        if coalesce(e ->> 'key', '') !~ '^x_[a-z0-9_]{1,40}$' or coalesce(trim(e ->> 'label'), '') = '' then raise exception 'Saisie libre invalide pour %', k using errcode = '22023'; end if;
        saisies := array_append(saisies, e ->> 'key');
      when 'fixe' then if jsonb_typeof(e -> 'value') <> 'string' or length(e ->> 'value') > 2000 then raise exception 'Valeur fixe invalide pour %', k using errcode = '22023'; end if;
      when 'ignorer' then null;
      else raise exception 'Source inconnue pour %', k using errcode = '22023';
    end case;
  end loop;
  if jsonb_typeof(p_defaults) <> 'object' then raise exception 'Valeurs par défaut invalides' using errcode = '22023'; end if;
  for k, e in select * from jsonb_each(p_defaults) loop
    if not (k = any(editable) or k = any(saisies)) then raise exception 'Valeur par défaut non modifiable : %', k using errcode = '22023'; end if;
    if jsonb_typeof(e) not in ('string', 'number') then raise exception 'Valeur par défaut invalide : %', k using errcode = '22023'; end if;
  end loop;
end $$;

create or replace function public.contract_prefill(p_agent uuid, p_file_template uuid default null)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare a public.agents; t public.contract_template_versions := private.current_contract_template();
  r public.pay_rule_versions := private.current_pay_rules(); v_rate jsonb; v_grade text; v_service text; v_sup text; v_base jsonb; v_defaults jsonb := '{}';
begin
  perform private.require_perm('rh.contracts');
  select * into a from public.agents where id = p_agent;
  if a.id is null then raise exception 'Agent introuvable' using errcode = 'P0002'; end if;
  v_rate := private.agent_rate(p_agent, r.params);
  select name into v_grade from public.grades where id = a.grade_id;
  select name into v_service from public.services where id = a.service_id;
  select first_name || ' ' || upper(last_name) into v_sup from public.agents where id = a.superior_id;
  if p_file_template is not null then
    select defaults into v_defaults from public.contract_file_template_versions where id = p_file_template;
  end if;
  v_base := jsonb_strip_nulls(jsonb_build_object(
    'poste', coalesce(a.position, v_grade), 'service', v_service, 'superieur', v_sup,
    'priseFonctions', coalesce(a.start_date, a.arrival_date, current_date), 'type', 'CDI',
    'dateSignature', (now() at time zone 'Europe/Paris')::date,
    'taux', (v_rate ->> 'taux')::numeric, 'heures', (r.params ->> 'plafondHeures')::numeric,
    'horaires', coalesce(t.fields ->> 'horaires', '21H – 23H'), 'essai', t.fields ->> 'essai'))
    || coalesce(t.fields -> '__defaults', '{}'::jsonb) || coalesce(v_defaults, '{}'::jsonb);
  return v_base || jsonb_strip_nulls(jsonb_build_object('nom', a.first_name || ' ' || upper(a.last_name), 'discordId', a.discord_id,
      'naissance', a.birth_date, 'adresse', a.address, 'email', a.email, 'telephone', a.phone))
    || jsonb_build_object('_tauxSource', case when v_defaults ? 'taux' then 'modele' else v_rate ->> 'source' end);
end $$;
