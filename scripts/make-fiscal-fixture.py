"""Génère un jeu de cas de calcul fiscal ANONYMISÉ à partir de la sauvegarde.

Usage : python3 -I scripts/make-fiscal-fixture.py <sauvegarde.json> > supabase/tests/fixtures/fiscal_cases.sql
Seuls les montants sont conservés (aucun nom, aucun identifiant Discord).
"""
import json, sys
d = json.load(open(sys.argv[1]))['collections']
cfg = d['config']['main']
params = {k: cfg[k] for k in ('baremeIS', 'baremeCot', 'baremeCotBase', 'majoration', 'delaiJours', 'exoIS', 'exoCot',
                              'exoPeriodes', 'exoDegressif', 'exoActive')}
cur_is = {t['taux'] for t in cfg['baremeIS']}
print("create temp table fiscal_cases(n int, cot_base text, ca bigint, charges bigint, salaries jsonb, exo jsonb,"
      " maj_pct numeric, expected jsonb, same_bareme boolean);")
n = 0
for v in d['declarations'].values():
    if v.get('taxationOffice'):
        continue  # base estimée par l'administration, non recalculable
    n += 1
    sal = [{'nom': f'Salarié {i+1}', 'salaire': s['salaire']} for i, s in enumerate(v['salaries'])]
    ex = v.get('exoneration')
    exo = None if not ex else {'rang': ex['rang'], 'sur': ex['sur'], 'degressif': ex['degressif'],
                               'exoIS': cfg['exoIS'], 'exoCot': cfg['exoCot'], 'fin': ex['fin']}
    exp = {k: v[k] for k in ('resultat', 'impot', 'cotisations', 'majoration', 'total', 'masse')}
    same = {t['taux'] for t in v['detail']['is']} <= cur_is
    print("insert into fiscal_cases values (%d, %s, %d, %d, %s, %s, %s, %s, %s);" % (
        n, "'%s'" % v['detail']['cotBase'], v['ca'], v['charges'],
        "'%s'::jsonb" % json.dumps(sal), "'%s'::jsonb" % json.dumps(exo) if exo else 'null',
        v['majPct'], "'%s'::jsonb" % json.dumps(exp), 'true' if same else 'false'))
print("create temp table fiscal_params as select '%s'::jsonb as params;" % json.dumps(params, ensure_ascii=False).replace("'", "''"))
