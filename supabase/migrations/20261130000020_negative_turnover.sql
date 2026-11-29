-- =============================================================================
-- 0020 — Chiffre d'affaires négatif autorisé (entreprise déficitaire) : le
-- bénéfice net est alors négatif, aucun impôt sur le bénéfice n'est dû ; les
-- cotisations sur les salaires restent dues. Les déclarations existantes ne
-- changent pas (calcul figé à leur dépôt).
-- =============================================================================
alter table public.tax_declarations drop constraint if exists tax_declarations_ca_check;

create or replace function private.compute_declaration(
  p_params jsonb, p_ca bigint, p_charges bigint, p_salaries jsonb, p_exo jsonb, p_maj_pct numeric,
  p_credit bigint default 0)
returns jsonb language plpgsql immutable as $$
declare
  v_masse bigint; v_resultat bigint; v_is jsonb; v_cot jsonb := jsonb_build_object('total', 0, 'tranches', '[]'::jsonb);
  v_cot_base text := coalesce(p_params ->> 'baremeCotBase', 'individuel');
  s jsonb; v_one jsonb; v_sal_rows jsonb := '[]'::jsonb;
  v_impot_brut bigint; v_cot_brut bigint; v_impot bigint; v_cotis bigint;
  v_f numeric; v_tis numeric; v_tcot numeric; v_mis bigint := 0; v_mcot bigint := 0;
  v_maj bigint; v_exo_out jsonb := null;
begin
  -- Chiffre d'affaires négatif autorisé (activité déficitaire) ; charges positives.
  if p_charges < 0 then
    raise exception 'Charges négatives interdites' using errcode = '22023';
  end if;
  select coalesce(sum((x ->> 'salaire')::bigint), 0) into v_masse from jsonb_array_elements(coalesce(p_salaries, '[]')) x;
  if exists (select 1 from jsonb_array_elements(coalesce(p_salaries, '[]')) x where (x ->> 'salaire')::bigint < 0) then
    raise exception 'Salaire négatif interdit' using errcode = '22023';
  end if;
  v_resultat := p_ca - p_charges - v_masse;
  v_is := private.progressive(v_resultat, p_params -> 'baremeIS');
  v_impot_brut := (v_is ->> 'total')::bigint;

  if v_cot_base = 'masse' then
    v_cot := private.progressive(v_masse, p_params -> 'baremeCot');
  else
    for s in select * from jsonb_array_elements(coalesce(p_salaries, '[]')) loop
      v_one := private.progressive((s ->> 'salaire')::numeric, p_params -> 'baremeCot');
      v_cot := jsonb_build_object('total', (v_cot ->> 'total')::bigint + (v_one ->> 'total')::bigint,
        'tranches', private.merge_tranches(v_cot -> 'tranches', v_one -> 'tranches'));
      v_sal_rows := v_sal_rows || jsonb_build_object('nom', s ->> 'nom', 'salaire', (s ->> 'salaire')::bigint,
        'cotisation', (v_one ->> 'total')::bigint,
        'taux', case when (s ->> 'salaire')::numeric > 0
                then round((v_one ->> 'total')::numeric * 100 / (s ->> 'salaire')::numeric, 2) else 0 end);
    end loop;
  end if;
  v_cot_brut := (v_cot ->> 'total')::bigint;

  v_impot := v_impot_brut; v_cotis := v_cot_brut;
  if p_exo is not null then
    v_f := case when (p_exo ->> 'degressif')::boolean
                then ((p_exo ->> 'sur')::numeric - (p_exo ->> 'rang')::numeric + 1) / (p_exo ->> 'sur')::numeric
                else 1 end;
    v_tis := round((p_exo ->> 'exoIS')::numeric * v_f, 1);
    v_tcot := round((p_exo ->> 'exoCot')::numeric * v_f, 1);
    v_mis := round(v_impot_brut * v_tis / 100);
    v_mcot := round(v_cot_brut * v_tcot / 100);
    v_impot := v_impot_brut - v_mis;
    v_cotis := v_cot_brut - v_mcot;
    v_exo_out := jsonb_build_object('rang', (p_exo ->> 'rang')::int, 'sur', (p_exo ->> 'sur')::int,
      'fin', p_exo ->> 'fin', 'degressif', (p_exo ->> 'degressif')::boolean,
      'tauxIS', v_tis, 'tauxCot', v_tcot, 'impotBrut', v_impot_brut, 'cotisationsBrutes', v_cot_brut,
      'montantIS', v_mis, 'montantCot', v_mcot);
  end if;

  v_maj := round((v_impot + v_cotis) * coalesce(p_maj_pct, 0) / 100);
  return jsonb_build_object(
    'ca', p_ca, 'charges', p_charges, 'masse', v_masse, 'resultat', v_resultat,
    'nbSalaries', jsonb_array_length(coalesce(p_salaries, '[]')),
    'impotBrut', v_impot_brut, 'cotisationsBrutes', v_cot_brut,
    'impot', v_impot, 'cotisations', v_cotis,
    'tauxIS', case when v_resultat > 0 then round(v_impot_brut::numeric * 100 / v_resultat, 2) else 0 end,
    'tauxCot', case when v_masse > 0 then round(v_cot_brut::numeric * 100 / v_masse, 2) else 0 end,
    'majPct', coalesce(p_maj_pct, 0), 'majoration', v_maj, 'credit', coalesce(p_credit, 0),
    'total', v_impot + v_cotis + v_maj - coalesce(p_credit, 0),
    'exoneration', v_exo_out,
    'detail', jsonb_build_object('is', v_is -> 'tranches', 'cot', v_cot -> 'tranches',
      'cotBase', v_cot_base, 'salaries', v_sal_rows));
end $$;
