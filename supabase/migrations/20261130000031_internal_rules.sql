-- =============================================================================
-- 0031 — Règlement intérieur : catégories (titre, couleur, ordre) au contenu mis
-- en forme (police, taille, couleur, gras, souligné, puces…). Lisible par tous
-- les comptes validés ; modifiable avec reglement.manage. Chaque changement est
-- conservé dans l'historique.
-- =============================================================================
insert into public.permissions(code, category, label, sensitive) values
  ('reglement.manage', 'Règlement intérieur', 'Modifier le règlement intérieur (catégories et contenu)', false)
on conflict (code) do nothing;

create table public.rules_sections (
  id uuid primary key default gen_random_uuid(),
  title text not null check (length(trim(title)) between 1 and 120),
  color text not null default '#1f3a8a' check (color ~ '^#[0-9a-f]{6}$'),
  content jsonb not null default '{"type":"doc","content":[]}'::jsonb check (jsonb_typeof(content) = 'object' and length(content::text) <= 300000),
  sort_order int not null default 0,
  updated_by_name text,
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);

create table public.rules_history (
  id uuid primary key default gen_random_uuid(),
  section_id uuid not null,
  action text not null check (action in ('creation', 'modification', 'suppression')),
  title text not null,
  content jsonb not null,
  author_name text,
  created_by uuid references public.profiles(id),
  created_at timestamptz not null default now()
);
create index rules_history_section_idx on public.rules_history(section_id, created_at desc);
create trigger rules_history_nodelete before delete on public.rules_history for each row execute function private.forbid_delete();
create trigger rules_history_noupdate before update on public.rules_history for each row execute function private.forbid_update();

create or replace function public.rules_section_save(p_id uuid, p_title text, p_color text, p_content jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := p_id;
begin
  perform private.require_perm('reglement.manage');
  if coalesce(trim(p_title), '') = '' or length(trim(p_title)) > 120 then raise exception 'Titre de la catégorie obligatoire (120 caractères au plus)' using errcode = '22023'; end if;
  if coalesce(p_color, '') !~ '^#[0-9a-f]{6}$' then raise exception 'Couleur invalide' using errcode = '22023'; end if;
  if p_content is null or jsonb_typeof(p_content) <> 'object' or p_content ->> 'type' <> 'doc' then raise exception 'Contenu invalide' using errcode = '22023'; end if;
  if length(p_content::text) > 300000 then raise exception 'Contenu trop long' using errcode = '22023'; end if;
  if v_id is null then
    insert into public.rules_sections(title, color, content, sort_order, updated_by_name)
    values (trim(p_title), p_color, p_content, coalesce((select max(sort_order) + 1 from public.rules_sections), 0), private.actor_name())
    returning id into v_id;
  else
    update public.rules_sections set title = trim(p_title), color = p_color, content = p_content, updated_by_name = private.actor_name(), updated_at = now()
    where id = v_id;
    if not found then raise exception 'Catégorie introuvable' using errcode = 'P0002'; end if;
  end if;
  insert into public.rules_history(section_id, action, title, content, author_name, created_by)
  values (v_id, case when p_id is null then 'creation' else 'modification' end, trim(p_title), p_content, private.actor_name(), auth.uid());
  perform private.audit(case when p_id is null then 'rules_section_create' else 'rules_section_update' end, 'rules_sections', v_id::text, null, jsonb_build_object('title', trim(p_title)), 'reglement');
  return v_id;
end $$;

create or replace function public.rules_section_delete(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.rules_sections;
begin
  perform private.require_perm('reglement.manage');
  select * into s from public.rules_sections where id = p_id;
  if s.id is null then raise exception 'Catégorie introuvable' using errcode = 'P0002'; end if;
  insert into public.rules_history(section_id, action, title, content, author_name, created_by) values (s.id, 'suppression', s.title, s.content, private.actor_name(), auth.uid());
  delete from public.rules_sections where id = p_id;
  perform private.audit('rules_section_delete', 'rules_sections', p_id::text, jsonb_build_object('title', s.title), null, 'reglement');
end $$;

create or replace function public.rules_section_move(p_id uuid, p_dir int)
returns void language plpgsql security definer set search_path = '' as $$
declare v_ids uuid[]; i int; j int; t uuid;
begin
  perform private.require_perm('reglement.manage');
  select array_agg(id order by sort_order, created_at) into v_ids from public.rules_sections;
  i := array_position(v_ids, p_id);
  if i is null then raise exception 'Catégorie introuvable' using errcode = 'P0002'; end if;
  j := i + sign(p_dir)::int;
  if j < 1 or j > array_length(v_ids, 1) then return; end if;
  t := v_ids[i]; v_ids[i] := v_ids[j]; v_ids[j] := t;
  update public.rules_sections s set sort_order = x.n - 1 from unnest(v_ids) with ordinality x(id, n) where s.id = x.id;
end $$;

alter table public.rules_sections enable row level security;
alter table public.rules_history enable row level security;
revoke all on public.rules_sections, public.rules_history from anon, authenticated;
grant select on public.rules_sections, public.rules_history to authenticated;
create policy rules_read on public.rules_sections for select to authenticated using (private.is_approved());
create policy rules_history_read on public.rules_history for select to authenticated using (private.has_perm('reglement.manage'));
grant execute on function public.rules_section_save(uuid, text, text, jsonb), public.rules_section_delete(uuid), public.rules_section_move(uuid, int) to authenticated;
