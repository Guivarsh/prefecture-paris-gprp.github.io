-- =============================================================================
-- 0032 — Signatures (bannière d'e-mail / Discord) générées pour chaque agent :
-- photo, nom, fonction, adresse, identifiant Discord. Les textes de
-- l'organisation, la couleur, l'adresse par défaut et les logos se règlent
-- dans Administration → Signatures (admin.settings).
-- =============================================================================
insert into storage.buckets(id, name, public, file_size_limit, allowed_mime_types)
values ('branding', 'branding', true, 2097152, array['image/png', 'image/jpeg', 'image/webp'])
on conflict (id) do update set public = true, allowed_mime_types = excluded.allowed_mime_types;
create policy branding_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'branding' and private.has_perm('admin.settings') and name ~ '^[0-9a-f-]{36}\.(png|jpe?g|webp)$');

-- Réglages en vigueur (comptes validés : nécessaires pour produire sa signature).
create or replace function public.signature_settings()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  if not private.is_approved() then raise exception 'Compte non validé' using errcode = '42501'; end if;
  return coalesce(private.setting('signature'), '{}'::jsonb);
end $$;

create or replace function public.signature_settings_save(p_value jsonb, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare k text; v jsonb; l jsonb;
begin
  perform private.require_perm('admin.settings');
  if p_value is null or jsonb_typeof(p_value) <> 'object' then raise exception 'Réglages invalides' using errcode = '22023'; end if;
  for k, v in select * from jsonb_each(p_value) loop
    case k
      when 'titre', 'domaine' then if jsonb_typeof(v) <> 'string' or length(v #>> '{}') > 120 then raise exception 'Texte invalide : %', k using errcode = '22023'; end if;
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

grant execute on function public.signature_settings(), public.signature_settings_save(jsonb, text) to authenticated;
