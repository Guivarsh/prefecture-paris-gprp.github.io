-- Gestion de crise : tous les membres d'un service public (et plus seulement les
-- responsables ou le représentant désigné) peuvent agir pour leur service
-- (accusé de réception, mobilisation, missions, comptes rendus, échanges avec la
-- Préfecture) et modifier sa fiche de préparation.
CREATE OR REPLACE FUNCTION public.crise_fiche(p_account uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare a public.budget_accounts;
begin
  if not (private.crise_staff() or private.is_budget_member(p_account)) then raise exception 'Accès refusé' using errcode = '42501'; end if;
  select * into a from public.budget_accounts where id = p_account;
  if a.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  return jsonb_build_object('account_id', a.id, 'name', a.name, 'kind', a.kind, 'fiche', private.crise_fiche_json(a.id),
    'canEdit', private.crise_manager() or private.is_budget_member(p_account),
    'members', coalesce((select jsonb_agg(jsonb_build_object('discord_id', m.discord_id, 'name', m.name, 'role', m.role) order by m.name)
      from public.budget_account_members m where m.account_id = p_account and m.revoked_at is null), '[]'::jsonb));
end $function$;

CREATE OR REPLACE FUNCTION public.crise_fiche_save(p_account uuid, p jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  a public.budget_accounts; old public.crise_fiches; v_mat jsonb := '[]'::jsonb; it jsonb; v_q text; v_sup boolean; v_rep_changed boolean; s record;
begin
  select * into a from public.budget_accounts where id = p_account;
  if a.id is null then raise exception 'Service introuvable' using errcode = 'P0002'; end if;
  if not (private.crise_manager() or private.is_budget_member(p_account)) then
    raise exception 'Seuls les membres du service peuvent modifier la fiche' using errcode = '42501';
  end if;
  if jsonb_typeof(coalesce(p -> 'materiel', '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p -> 'materiel', '[]'::jsonb)) > 100 then
    raise exception 'Liste de matériels invalide' using errcode = '22023';
  end if;
  for it in select * from jsonb_array_elements(coalesce(p -> 'materiel', '[]'::jsonb)) loop
    if coalesce(it ->> 'categorie', '') not in ('vehicule', 'equipement', 'specialise', 'communication', 'autre') then
      raise exception 'Catégorie de matériel inconnue' using errcode = '22023';
    end if;
    v_q := coalesce(it ->> 'quantite', '0');
    if v_q !~ '^[0-9]{1,6}$' then raise exception 'Quantité invalide' using errcode = '22023'; end if;
    v_mat := v_mat || jsonb_build_array(jsonb_build_object('categorie', it ->> 'categorie',
      'designation', private.crise_txt(it, 'designation', 120, 'Désignation du matériel'), 'quantite', v_q::int));
  end loop;
  v_sup := coalesce(private.crise_txt(p, 'sup_last_name', 80), private.crise_txt(p, 'sup_first_name', 80), private.crise_txt(p, 'sup_phone', 40),
    private.crise_txt(p, 'sup_grade', 80), private.crise_txt(p, 'sup_function', 120)) is not null;
  if coalesce(p ->> 'rep_email', '') <> '' and p ->> 'rep_email' !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    raise exception 'Adresse électronique invalide' using errcode = '22023';
  end if;
  if coalesce(p ->> 'rep_discord', '') <> '' and p ->> 'rep_discord' !~ '^[0-9]{5,25}$' or coalesce(p ->> 'sup_discord', '') <> '' and p ->> 'sup_discord' !~ '^[0-9]{5,25}$' then
    raise exception 'Identifiant Discord numérique attendu' using errcode = '22023';
  end if;
  select * into old from public.crise_fiches where account_id = p_account for update;
  insert into public.crise_fiches as f(account_id, rep_grade, rep_last_name, rep_first_name, rep_phone, rep_function, rep_service, rep_email, rep_discord, rep_notes,
    sup_grade, sup_last_name, sup_first_name, sup_phone, sup_function, sup_discord, consignes, staff_total, staff_lead, skills, availability, materiel, observations,
    updated_at, updated_by_name)
  values (p_account,
    private.crise_txt(p, 'rep_grade', 80, 'Grade du représentant'), private.crise_txt(p, 'rep_last_name', 80, 'Nom du représentant'),
    private.crise_txt(p, 'rep_first_name', 80, 'Prénom du représentant'), private.crise_txt(p, 'rep_phone', 40, 'Téléphone du représentant'),
    private.crise_txt(p, 'rep_function', 120, 'Fonction du représentant'), private.crise_txt(p, 'rep_service', 120, 'Service d''appartenance du représentant'),
    private.crise_txt(p, 'rep_email', 160), private.crise_txt(p, 'rep_discord', 25), private.crise_txt(p, 'rep_notes', 2000),
    case when v_sup then private.crise_txt(p, 'sup_grade', 80, 'Grade du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_last_name', 80, 'Nom du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_first_name', 80, 'Prénom du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_phone', 40, 'Téléphone du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_function', 120, 'Fonction du suppléant') end,
    case when v_sup then private.crise_txt(p, 'sup_discord', 25) end,
    private.crise_txt(p, 'consignes', 8000), private.crise_int(p, 'staff_total'), private.crise_int(p, 'staff_lead'),
    private.crise_txt(p, 'skills', 3000), private.crise_txt(p, 'availability', 2000), v_mat, private.crise_txt(p, 'observations', 6000),
    now(), private.actor_name())
  on conflict (account_id) do update set rep_grade = excluded.rep_grade, rep_last_name = excluded.rep_last_name, rep_first_name = excluded.rep_first_name,
    rep_phone = excluded.rep_phone, rep_function = excluded.rep_function, rep_service = excluded.rep_service, rep_email = excluded.rep_email,
    rep_discord = excluded.rep_discord, rep_notes = excluded.rep_notes, sup_grade = excluded.sup_grade, sup_last_name = excluded.sup_last_name,
    sup_first_name = excluded.sup_first_name, sup_phone = excluded.sup_phone, sup_function = excluded.sup_function, sup_discord = excluded.sup_discord,
    consignes = excluded.consignes, staff_total = excluded.staff_total, staff_lead = excluded.staff_lead, skills = excluded.skills,
    availability = excluded.availability, materiel = excluded.materiel, observations = excluded.observations,
    updated_at = now(), updated_by_name = excluded.updated_by_name;

  v_rep_changed := old.account_id is null
    or (old.rep_grade, old.rep_last_name, old.rep_first_name, old.rep_phone, old.sup_last_name, old.sup_first_name, old.sup_phone)
       is distinct from (private.crise_txt(p, 'rep_grade', 80), private.crise_txt(p, 'rep_last_name', 80), private.crise_txt(p, 'rep_first_name', 80),
         private.crise_txt(p, 'rep_phone', 40), case when v_sup then private.crise_txt(p, 'sup_last_name', 80) end,
         case when v_sup then private.crise_txt(p, 'sup_first_name', 80) end, case when v_sup then private.crise_txt(p, 'sup_phone', 40) end);
  perform private.crise_log(null, p_account, case when old.account_id is null then 'fiche_creation' else 'fiche_modification' end,
    'Fiche de préparation de ' || a.name || case when old.account_id is null then ' créée' else ' mise à jour' end,
    jsonb_build_object('avant', case when old.account_id is not null then to_jsonb(old) - 'account_id' end, 'apres', private.crise_fiche_json(p_account)));
  if v_rep_changed and old.account_id is not null then
    for s in select cs.dispositif_id from public.crise_services cs join public.crise_dispositifs d on d.id = cs.dispositif_id
             where cs.account_id = p_account and cs.removed_at is null and d.status <> 'cloture' loop
      perform private.crise_log(s.dispositif_id, p_account, 'representant', 'Changement de représentant : ' || a.name,
        jsonb_build_object('representant', concat_ws(' ', private.crise_txt(p, 'rep_grade', 80), private.crise_txt(p, 'rep_first_name', 80), upper(private.crise_txt(p, 'rep_last_name', 80))),
          'telephone', private.crise_txt(p, 'rep_phone', 40)));
    end loop;
  end if;
end $function$;

CREATE OR REPLACE FUNCTION private.crise_actor(p_account uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  select private.is_budget_member(p_account)
$function$;

