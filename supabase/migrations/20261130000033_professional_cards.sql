-- =============================================================================
-- 0033 — Cartes professionnelles : textes de la carte (bandeau, titre, pied)
-- réglés avec les signatures (Administration → Signatures et cartes).
-- =============================================================================
create or replace function public.signature_settings_save(p_value jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; l jsonb;
begin
  perform private.require_perm('admin.settings');
  if p_value is null or jsonb_typeof(p_value) <> 'object' then raise exception 'Réglages invalides' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_value) loop
    case k
      when 'titre', 'domaine', 'carteEntete', 'carteTitre', 'cartePied1', 'cartePied2' then if jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 120 then raise exception 'Texte invalide : %', k using errcode = '22023'; end if;
      when 'couleur' then if coalesce(v #>> '{}', '') !~ '^#[0-9a-f]{6}$' then raise exception 'Couleur invalide' using errcode = '22023'; end if;
      when 'afficherEmail', 'afficherDiscord', 'afficherBandeau' then if jsonb_typeof(v) <> 'boolean' then raise exception 'Oui ou non attendu : %', k using errcode = '22023'; end if;
      when 'lignes' then
        if jsonb_typeof(v) <> 'array' or jsonb_array_length(v) > 4 then raise exception '4 lignes au plus' using errcode = '22023'; end if;
        for l in select * from jsonb_array_elements(v) loop
          if jsonb_typeof(l) <> 'string' or length(l #>> '{}') > 120 then raise exception 'Ligne invalide' using errcode = '22023'; end if;
        end loop;
      when 'logoHaut', 'logoBas', 'bandeau' then
        if v <> 'null'::jsonb and coalesce(v #>> '{}', '') !~ '^[0-9a-f-]{36}\.(png|jpe?g|webp)$' then raise exception 'Logo invalide' using errcode = '22023'; end if;
      else raise exception 'Réglage inconnu : %', k using errcode = '22023';
    end case;
  end loop;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'signature', coalesce(max(version), 0) + 1, p_value, coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Réglages des signatures'), auth.uid()
  from public.settings_versions where key = 'signature';
  perform private.audit('signature_settings_save', 'settings_versions', 'signature', null, p_value, 'admin', p_reason);
end $$;
