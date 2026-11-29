-- =============================================================================
-- 0024 — Remise à zéro fiscale : on repart d'une semaine donnée (ex. 2026-S48).
-- Les déclarations antérieures, leurs bulletins d'imposition, paiements et
-- pénalités sont retirés ; une copie intégrale est conservée dans
-- fiscal_reset_archive (rien n'est perdu). Le début du suivi fiscal des règles
-- passe à cette semaine : aucune semaine antérieure n'est plus exigée, relancée
-- ni majorée, et l'import de la sauvegarde ne les recrée pas.
-- =============================================================================
create table public.fiscal_reset_archive (
  id uuid primary key default gen_random_uuid(),
  from_period text not null check (from_period ~ '^[0-9]{4}-S[0-9]{2}$'),
  counts jsonb not null,
  data jsonb not null,
  reason text not null,
  created_by uuid references public.profiles(id),
  created_by_name text,
  created_at timestamptz not null default now()
);
create trigger fiscal_reset_archive_nodelete before delete on public.fiscal_reset_archive for each row execute function private.forbid_delete();
create trigger fiscal_reset_archive_noupdate before update on public.fiscal_reset_archive for each row execute function private.forbid_update();

create or replace function public.fiscal_reset_preview(p_from text)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.require_perm('finance.rules');
  perform private.period_monday(p_from);
  return jsonb_build_object(
    'declarations', (select count(*) from public.tax_declarations where period < p_from),
    'companies', (select count(distinct company_id) from public.tax_declarations where period < p_from),
    'assessments', (select count(*) from public.tax_assessments a join public.tax_declarations d on d.id = a.declaration_id where d.period < p_from),
    'payments', (select count(*) from public.company_payments p where p.assessment_id in (select a.id from public.tax_assessments a join public.tax_declarations d on d.id = a.declaration_id where d.period < p_from)
      or p.penalty_id in (select id from public.company_penalties where declaration_id in (select id from public.tax_declarations where period < p_from))),
    'penalties', (select count(*) from public.company_penalties where declaration_id in (select id from public.tax_declarations where period < p_from)),
    'currentStart', (private.current_tax_rules()).params ->> 'debutSuivi');
end $$;

create or replace function public.fiscal_reset(p_from text, p_confirm text, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_decl uuid[]; v_ass uuid[]; v_pen uuid[]; v_pay uuid[]; v_counts jsonb; v_archive uuid; r public.tax_rule_versions := private.current_tax_rules(); v int;
begin
  perform private.require_perm('finance.rules');
  perform private.period_monday(p_from);
  if coalesce(p_confirm, '') <> 'REMETTRE A ZERO' then raise exception 'Confirmation incorrecte : tapez REMETTRE A ZERO' using errcode = '22023'; end if;
  select coalesce(array_agg(id), '{}') into v_decl from public.tax_declarations where period < p_from;
  select coalesce(array_agg(id), '{}') into v_ass from public.tax_assessments where declaration_id = any(v_decl);
  select coalesce(array_agg(id), '{}') into v_pen from public.company_penalties where declaration_id = any(v_decl);
  select coalesce(array_agg(id), '{}') into v_pay from public.company_payments where assessment_id = any(v_ass) or penalty_id = any(v_pen);
  v_counts := jsonb_build_object('declarations', cardinality(v_decl), 'assessments', cardinality(v_ass), 'penalties', cardinality(v_pen), 'payments', cardinality(v_pay));

  -- Copie intégrale avant retrait.
  insert into public.fiscal_reset_archive(from_period, counts, data, reason, created_by, created_by_name)
  values (p_from, v_counts, jsonb_build_object(
      'declarations', (select coalesce(jsonb_agg(to_jsonb(d)), '[]') from public.tax_declarations d where d.id = any(v_decl)),
      'assessments', (select coalesce(jsonb_agg(to_jsonb(a)), '[]') from public.tax_assessments a where a.id = any(v_ass)),
      'penalties', (select coalesce(jsonb_agg(to_jsonb(p)), '[]') from public.company_penalties p where p.id = any(v_pen)),
      'payments', (select coalesce(jsonb_agg(to_jsonb(p)), '[]') from public.company_payments p where p.id = any(v_pay))),
    coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Remise à zéro des déclarations'), auth.uid(), private.actor_name())
  returning id into v_archive;

  -- Prévisions budgétaires liées aux bulletins retirés : supprimées si non validées, détachées sinon.
  if to_regclass('public.budget_forecasts') is not null then
    execute 'delete from public.budget_forecasts where assessment_id = any($1) and status <> ''validee''' using v_ass;
    execute 'update public.budget_forecasts set assessment_id = null where assessment_id = any($1)' using v_ass;
  end if;
  delete from public.company_payments where id = any(v_pay);
  delete from public.company_penalties where id = any(v_pen);
  update public.tax_assessments set supersedes_id = null where supersedes_id = any(v_ass);
  delete from public.tax_assessments where id = any(v_ass);
  perform set_config('app.allow_delete', 'tax_declarations', true);
  update public.tax_declarations set supersedes_id = null where supersedes_id = any(v_decl) and not (id = any(v_decl));
  delete from public.tax_declarations where id = any(v_decl);
  perform set_config('app.allow_delete', '', true);

  -- Nouveau début du suivi fiscal (nouvelle version des règles).
  if coalesce(r.params ->> 'debutSuivi', '') <> p_from then
    select coalesce(max(version), 0) + 1 into v from public.tax_rule_versions;
    insert into public.tax_rule_versions(version, params, reason, created_by)
    values (v, coalesce(r.params, '{}'::jsonb) || jsonb_build_object('debutSuivi', p_from), 'Remise à zéro : suivi fiscal à partir de ' || p_from, auth.uid());
  end if;
  insert into public.settings_versions(key, version, value, reason, created_by)
  select 'fiscal.reset', coalesce(max(version), 0) + 1, jsonb_build_object('from', p_from, 'archive', v_archive), 'Remise à zéro fiscale', auth.uid()
  from public.settings_versions where key = 'fiscal.reset';

  perform private.audit('fiscal_reset', 'tax_declarations', p_from, null, v_counts || jsonb_build_object('archive', v_archive), 'fiscalite', p_reason);
  return v_counts || jsonb_build_object('archive', v_archive);
end $$;

alter table public.fiscal_reset_archive enable row level security;
revoke all on public.fiscal_reset_archive from anon, authenticated;
grant select (id, from_period, counts, reason, created_by_name, created_at) on public.fiscal_reset_archive to authenticated;
create policy fiscal_reset_archive_read on public.fiscal_reset_archive for select to authenticated using (private.has_any_perm(array['finance.rules', 'finance.read']));
grant execute on function public.fiscal_reset_preview(text), public.fiscal_reset(text, text, text) to authenticated;
