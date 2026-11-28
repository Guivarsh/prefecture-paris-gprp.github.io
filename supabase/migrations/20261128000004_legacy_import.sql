-- =============================================================================
-- 0004 — Conservation intégrale de la sauvegarde de l'ancienne application.
-- Chaque document de chaque collection est conservé tel quel (JSON brut),
-- y compris les modules hors périmètre du cahier des charges (trésorerie,
-- achats, véhicules…), afin de ne rien supprimer ni inventer.
-- =============================================================================
create table public.legacy_records (
  collection text not null,
  doc_id text not null,
  data jsonb not null,
  import_id uuid not null,
  imported_at timestamptz not null default now(),
  primary key (collection, doc_id)
);

create table public.legacy_imports (
  id uuid primary key default gen_random_uuid(),
  source_file text not null,
  source_exported_at timestamptz,
  source_sha256 text not null,
  report jsonb not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

alter table public.companies add column legacy jsonb;

insert into public.permissions(code, category, label, sensitive) values
  ('admin.legacy', 'Administration', 'Consulter les données brutes de l''ancienne application', true);

alter table public.legacy_records enable row level security;
alter table public.legacy_imports enable row level security;
revoke all on public.legacy_records, public.legacy_imports from anon, authenticated;
grant select on public.legacy_records, public.legacy_imports to authenticated;
create policy legacy_records_read on public.legacy_records for select to authenticated using (private.has_perm('admin.legacy'));
create policy legacy_imports_read on public.legacy_imports for select to authenticated using (private.has_perm('admin.legacy'));

create trigger legacy_records_nodelete before delete on public.legacy_records
  for each row execute function private.forbid_delete();
