-- Plans ORSEC / NOVI : aucun service n'est obligatoire, les services des modèles
-- sont seulement recommandés (pré-cochés à la création du dispositif).
create or replace function private.crise_services_recommandes(p jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select coalesce(jsonb_agg(case when jsonb_typeof(s) = 'object' then s || '{"required": false}'::jsonb else s end order by o), '[]'::jsonb)
  from jsonb_array_elements(coalesce(p, '[]'::jsonb)) with ordinality as t(s, o)
$$;

create or replace function private.crise_modele_sans_obligatoire()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.services := private.crise_services_recommandes(new.services);
  return new;
end $$;
create trigger crise_modeles_sans_obligatoire before insert or update of services on public.crise_modeles
  for each row execute function private.crise_modele_sans_obligatoire();

create or replace function private.crise_service_sans_obligatoire()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.required := false;
  return new;
end $$;
create trigger crise_services_sans_obligatoire before insert or update of required on public.crise_services
  for each row execute function private.crise_service_sans_obligatoire();

update public.crise_modeles set services = services where services::text like '%"required": true%';
update public.crise_services set required = false where required;
