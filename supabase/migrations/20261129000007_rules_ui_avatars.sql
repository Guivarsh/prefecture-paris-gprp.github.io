-- =============================================================================
-- 0007 — Règles fiscales administrables depuis le site, photo de profil.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Règles fiscales : version initiale = valeurs de la sauvegarde
--    (config.main du 25/11/2026). Ensuite, toute évolution se fait dans le site
--    (Finances publiques → Règles fiscales), versionnée et motivée.
-- -----------------------------------------------------------------------------
insert into public.tax_rule_versions(version, params, reason, source)
select 1, $json${
  "baremeMode": "progressif",
  "baremeIS": [
    {"taux": 0, "jusqua": 20000, "libelle": ""}, {"taux": 17, "jusqua": 100000, "libelle": ""},
    {"taux": 25, "jusqua": 300000, "libelle": ""}, {"taux": 35, "jusqua": 600000, "libelle": ""},
    {"taux": 43, "jusqua": 1000000, "libelle": ""}, {"taux": 45, "jusqua": null, "libelle": ""}],
  "baremeCot": [
    {"taux": 0, "jusqua": 20000, "libelle": ""}, {"taux": 10, "jusqua": 60000, "libelle": ""},
    {"taux": 15, "jusqua": 100000, "libelle": ""}, {"taux": 20, "jusqua": 120000, "libelle": ""},
    {"taux": 80, "jusqua": null, "libelle": "Surtaxe infraction"}],
  "baremeCotBase": "individuel",
  "majoration": 10, "majorationOffice": 40, "majorationImpaye": 10,
  "delaiJours": 2, "delaiPaiementJours": 2, "delaiReponseJours": 5, "delaiMiseEnDemeureJours": 3,
  "exoActive": true, "exoIS": 85, "exoCot": 35, "exoPeriodes": 3, "exoDegressif": true,
  "periodicite": "semaine", "debutSuivi": "2026-S42",
  "rappelEcheance": {"actif": true, "heure": 18},
  "attestationJours": 28, "tauxIS": 20, "tauxCot": 25, "salaireMin": 0, "devise": "€", "timezone": "Europe/Paris"
}$json$::jsonb, 'Valeurs de la sauvegarde du 25/11/2026 (config.main)', 'import'
where not exists (select 1 from public.tax_rule_versions);

-- Contrôle serveur complet des paramètres (le formulaire n'est qu'une aide).
create or replace function private.validate_tax_params(p jsonb)
returns void language plpgsql immutable as $$
declare k text; b text; t jsonb; prev numeric; n int; i int := 0;
begin
  foreach k in array array['majoration', 'majorationOffice', 'majorationImpaye', 'exoIS', 'exoCot'] loop
    if p ? k and ((p ->> k)::numeric < 0 or (p ->> k)::numeric > 100) then
      raise exception 'Paramètre % : pourcentage entre 0 et 100 attendu', k using errcode = '22023';
    end if;
  end loop;
  foreach k in array array['delaiJours', 'delaiPaiementJours', 'exoPeriodes'] loop
    if p ? k and ((p ->> k)::numeric < 0 or (p ->> k)::numeric > 60 or (p ->> k)::numeric <> floor((p ->> k)::numeric)) then
      raise exception 'Paramètre % : nombre entier de jours/semaines entre 0 et 60 attendu', k using errcode = '22023';
    end if;
  end loop;
  if coalesce(p ->> 'baremeCotBase', 'individuel') not in ('individuel', 'masse') then
    raise exception 'Base des cotisations invalide' using errcode = '22023';
  end if;
  if p ? 'debutSuivi' and (p ->> 'debutSuivi') !~ '^[0-9]{4}-S[0-9]{2}$' then
    raise exception 'Début du suivi : format AAAA-Snn attendu' using errcode = '22023';
  end if;
  foreach b in array array['baremeIS', 'baremeCot'] loop
    if jsonb_typeof(p -> b) <> 'array' or jsonb_array_length(p -> b) = 0 then
      raise exception 'Barème % : au moins une tranche est requise', b using errcode = '22023';
    end if;
    n := jsonb_array_length(p -> b); prev := null; i := 0;
    for t in select * from jsonb_array_elements(p -> b) loop
      i := i + 1;
      if (t ->> 'taux') is null or (t ->> 'taux')::numeric < 0 or (t ->> 'taux')::numeric > 100 then
        raise exception 'Barème %, tranche % : taux entre 0 et 100 attendu', b, i using errcode = '22023';
      end if;
      if i < n and nullif(t ->> 'jusqua', '') is null then
        raise exception 'Barème %, tranche % : seule la dernière tranche peut être illimitée', b, i using errcode = '22023';
      end if;
      if i = n and nullif(t ->> 'jusqua', '') is not null then
        raise exception 'Barème % : la dernière tranche doit être illimitée', b using errcode = '22023';
      end if;
      if nullif(t ->> 'jusqua', '') is not null then
        if (t ->> 'jusqua')::numeric <= coalesce(prev, 0) then
          raise exception 'Barème %, tranche % : les seuils doivent être croissants et positifs', b, i using errcode = '22023';
        end if;
        prev := (t ->> 'jusqua')::numeric;
      end if;
    end loop;
  end loop;
end $$;

create or replace function public.tax_rules_publish(p_params jsonb, p_reason text)
returns int language plpgsql security definer
set search_path = '' as $$
declare v int; v_cur jsonb := (private.current_tax_rules()).params;
begin
  perform private.require_perm('finance.rules');
  if coalesce(trim(p_reason), '') = '' then raise exception 'Motif obligatoire' using errcode = '22023'; end if;
  -- Les clés non éditées dans le site sont conservées depuis la version en vigueur.
  p_params := coalesce(v_cur, '{}'::jsonb) || p_params;
  perform private.validate_tax_params(p_params);
  if p_params is not distinct from v_cur then raise exception 'Aucune modification par rapport à la version en vigueur' using errcode = '22023'; end if;
  select coalesce(max(version), 0) + 1 into v from public.tax_rule_versions;
  insert into public.tax_rule_versions(version, params, reason, created_by) values (v, p_params, p_reason, auth.uid());
  perform private.audit('tax_rules_publish', 'tax_rule_versions', v::text, v_cur, p_params, 'fiscalite', p_reason);
  perform private.notify_perm('finance.declarations', 'fiscalite', 'Nouvelles règles fiscales (version ' || v || ')',
    p_reason, '/fiscalite/regles', 'normal', 'tax_rule_versions', v::text, 'rules-' || v);
  return v;
end $$;

-- Simulateur : calcule une déclaration fictive avec des règles en cours
-- d'édition (aucune écriture). Même moteur que le dépôt réel.
create or replace function public.tax_rules_simulate(
  p_params jsonb, p_ca bigint, p_charges bigint, p_salaries jsonb, p_exo_rank int default null, p_late boolean default false)
returns jsonb language plpgsql stable security definer
set search_path = '' as $$
declare v_exo jsonb := null;
begin
  if not private.has_any_perm(array['finance.rules', 'finance.read', 'finance.declarations']) then
    raise exception 'Permission refusée' using errcode = '42501';
  end if;
  perform private.validate_tax_params(p_params);
  if p_exo_rank is not null and coalesce((p_params ->> 'exoActive')::boolean, false) then
    if p_exo_rank < 1 or p_exo_rank > (p_params ->> 'exoPeriodes')::int then
      raise exception 'Rang d''exonération hors de la période d''exonération' using errcode = '22023';
    end if;
    v_exo := jsonb_build_object('rang', p_exo_rank, 'sur', (p_params ->> 'exoPeriodes')::int,
      'degressif', (p_params ->> 'exoDegressif')::boolean, 'exoIS', (p_params ->> 'exoIS')::numeric,
      'exoCot', (p_params ->> 'exoCot')::numeric, 'fin', null);
  end if;
  return private.compute_declaration(p_params, p_ca, p_charges, coalesce(p_salaries, '[]'::jsonb), v_exo,
    case when p_late then (p_params ->> 'majoration')::numeric else 0 end);
end $$;

grant execute on function public.tax_rules_simulate(jsonb, bigint, bigint, jsonb, int, boolean) to authenticated;

-- -----------------------------------------------------------------------------
-- 2. Photo de profil : bucket public d'images (lecture), écriture limitée au
--    dossier personnel <user_id>/, 2 Mo, formats image uniquement.
-- -----------------------------------------------------------------------------
alter table public.profiles add column photo_path text
  check (photo_path is null or photo_path ~ '^[0-9a-f-]{36}/[A-Za-z0-9._-]{1,80}$');

insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('avatars', 'avatars', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, file_size_limit = 2097152, allowed_mime_types = array['image/png', 'image/jpeg', 'image/webp'];

create or replace function private.can_use_own_avatar_folder(p_name text)
returns boolean language sql stable security definer
set search_path = '' as $$
  select auth.uid() is not null
     and (storage.foldername(p_name))[1] = auth.uid()::text
     and private.current_status() in ('pending', 'approved')
$$;

create policy avatars_read_own on storage.objects for select to authenticated
  using (bucket_id = 'avatars' and private.can_use_own_avatar_folder(name));
create policy avatars_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'avatars' and private.can_use_own_avatar_folder(name));
create policy avatars_update_own on storage.objects for update to authenticated
  using (bucket_id = 'avatars' and private.can_use_own_avatar_folder(name))
  with check (bucket_id = 'avatars' and private.can_use_own_avatar_folder(name));
create policy avatars_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'avatars' and private.can_use_own_avatar_folder(name));

create or replace function public.set_my_photo(p_path text)
returns void language plpgsql security definer
set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentification requise' using errcode = '28000'; end if;
  if private.current_status() not in ('pending', 'approved') then raise exception 'Compte bloqué' using errcode = '42501'; end if;
  if p_path is not null and split_part(p_path, '/', 1) <> auth.uid()::text then
    raise exception 'La photo doit se trouver dans votre dossier personnel' using errcode = '42501';
  end if;
  update public.profiles set photo_path = p_path where id = auth.uid();
end $$;
grant execute on function public.set_my_photo(text) to authenticated;

-- Le profil suit en temps réel (photo, grade, statut) pour la barre supérieure.
alter publication supabase_realtime add table public.profiles;

-- 3. L'administrateur initial peut aussi consulter et régler la fiscalité.
create or replace function private.grant_bootstrap_rh()
returns void language sql security definer
set search_path = '' as $$
  insert into public.user_permissions(user_id, permission_code)
  select p.id, perm from public.profiles p join private.bootstrap_admins b on b.discord_id = p.discord_id
  cross join unnest(array['rh.read', 'rh.write', 'finance.read', 'finance.rules']) perm
  where p.status = 'approved'
  on conflict do nothing
$$;
select private.grant_bootstrap_rh();
