import { useEffect, useState } from 'react';
import { Coins, Plus, Save, Scale, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime } from '@/lib/format';
import type { Grade } from '@/types/db';

interface PayParams {
  plafondHeures: number; payeMax: number;
  grades: { grade_id: string; grade: string; taux: number }[];
  primes: { nom: string; heures: number; montant: number }[];
  retenues: { nom: string; type: 'fixe' | 'pourcentage'; valeur: number }[];
}
interface Version { id: string; version: number; params: PayParams; reason: string; created_at: string }
const num = (s: string) => (s === '' ? Number.NaN : Number(s));

export function PayRulesPage() {
  const q = useQuery(async () => {
    const [v, g] = await Promise.all([
      supabase.from('pay_rule_versions').select('*').order('version', { ascending: false }),
      supabase.from('grades').select('*').order('rank', { ascending: false }),
    ]);
    return { versions: unwrap(v) as Version[], grades: unwrap(g) as Grade[] };
  }, []);
  return <AsyncView state={q}>{(d) => <Editor {...d} reload={q.reload} />}</AsyncView>;
}

function Editor({ versions, grades, reload }: { versions: Version[]; grades: Grade[]; reload: () => Promise<void> }) {
  const { can } = useAuth();
  const toast = useToast();
  const cur = versions[0]!;
  const [p, setP] = useState<PayParams>(cur.params);
  useEffect(() => setP(cur.params), [cur]);
  const [confirm, setConfirm] = useState(false);
  const editable = can({ all: ['paie.rules'] });
  const rate = (gid: string) => p.grades.find((x) => x.grade_id === gid)?.taux;
  const setRate = (g: Grade, v: number) => setP({ ...p, grades: [...p.grades.filter((x) => x.grade_id !== g.id), ...(Number.isNaN(v) ? [] : [{ grade_id: g.id, grade: g.name, taux: v }])] });
  const errors = [
    !(p.plafondHeures > 0 && p.plafondHeures <= 168) && 'Plafond d’heures entre 1 et 168',
    !(p.payeMax > 0) && 'Plafond de paie positif',
    p.grades.some((x) => !(x.taux >= 0)) && 'Taux de grade invalides',
    p.primes.some((x) => !x.nom.trim() || !(x.heures >= 0) || !(x.montant >= 0)) && 'Primes : nom, seuil et montant requis',
    p.retenues.some((x) => !x.nom.trim() || !(x.valeur >= 0) || (x.type === 'pourcentage' && x.valeur > 100)) && 'Retenues invalides',
  ].filter(Boolean) as string[];
  const dirty = JSON.stringify(p) !== JSON.stringify(cur.params);

  return (
    <>
      <PageHeader eyebrow="Paie" title="Règles de paie" subtitle={`Version ${cur.version} en vigueur. Une nouvelle version ne modifie aucun bulletin déjà validé.`}
        actions={editable && <Button disabled={!dirty || errors.length > 0} onClick={() => setConfirm(true)}><Save /> Publier la version {cur.version + 1}</Button>} />
      {errors.length > 0 && <p className="mb-4 text-sm text-danger">{errors.join(' · ')}</p>}
      <div className="grid gap-6 xl:grid-cols-2">
        <Card title="Taux horaires par grade" description="Utilisés sauf si le contrat signé de l’agent fixe un taux." icon={<Coins />}>
          <table className="w-full text-sm"><tbody>{grades.map((g) => (
            <tr key={g.id} className="border-t border-border first:border-t-0">
              <td className="py-2 pr-3">{g.name}</td>
              <td className="w-36 py-2"><div className="relative"><input type="number" min={0} aria-label={`Taux ${g.name}`} disabled={!editable}
                className="field-input tabular pr-12" value={rate(g.id) ?? ''} onChange={(e) => setRate(g, num(e.target.value))} />
                <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted">€/h</span></div></td>
            </tr>))}</tbody></table>
        </Card>
        <div className="space-y-6">
          <Card title="Plafonds" icon={<Scale />}>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="text-sm"><span className="field-label">Heures payées max / semaine</span>
                <input type="number" className="field-input tabular" disabled={!editable} value={Number.isNaN(p.plafondHeures) ? '' : p.plafondHeures} onChange={(e) => setP({ ...p, plafondHeures: num(e.target.value) })} /></label>
              <label className="text-sm"><span className="field-label">Paie max / semaine (€)</span>
                <input type="number" className="field-input tabular" disabled={!editable} value={Number.isNaN(p.payeMax) ? '' : p.payeMax} onChange={(e) => setP({ ...p, payeMax: num(e.target.value) })} /></label>
            </div>
          </Card>
          <Card title="Primes de présence" description="La prime du palier le plus élevé atteint est versée." actions={editable && <Button size="sm" variant="secondary" onClick={() => setP({ ...p, primes: [...p.primes, { nom: '', heures: 0, montant: 0 }] })}><Plus /> Ajouter</Button>}>
            <div className="space-y-2">{p.primes.map((x, i) => (
              <div key={i} className="grid grid-cols-[1fr_90px_110px_auto] gap-2">
                <input aria-label="Nom de la prime" className="field-input" disabled={!editable} value={x.nom} onChange={(e) => setP({ ...p, primes: p.primes.map((y, j) => (j === i ? { ...y, nom: e.target.value } : y)) })} />
                <input aria-label="Seuil d’heures" type="number" className="field-input tabular" disabled={!editable} value={Number.isNaN(x.heures) ? '' : x.heures} onChange={(e) => setP({ ...p, primes: p.primes.map((y, j) => (j === i ? { ...y, heures: num(e.target.value) } : y)) })} />
                <input aria-label="Montant" type="number" className="field-input tabular" disabled={!editable} value={Number.isNaN(x.montant) ? '' : x.montant} onChange={(e) => setP({ ...p, primes: p.primes.map((y, j) => (j === i ? { ...y, montant: num(e.target.value) } : y)) })} />
                {editable && <Button size="sm" variant="ghost" aria-label="Supprimer" onClick={() => setP({ ...p, primes: p.primes.filter((_, j) => j !== i) })}><Trash2 /></Button>}
              </div>))}
              <p className="text-xs text-muted">Nom · seuil (heures) · montant (€)</p>
            </div>
          </Card>
          <Card title="Retenues configurées" description="Appliquées à tous les bulletins (en plus des retenues individuelles motivées)." actions={editable && <Button size="sm" variant="secondary" onClick={() => setP({ ...p, retenues: [...p.retenues, { nom: '', type: 'pourcentage', valeur: 0 }] })}><Plus /> Ajouter</Button>}>
            {p.retenues.length === 0 ? <p className="text-sm text-muted">Aucune retenue configurée.</p> : <div className="space-y-2">{p.retenues.map((x, i) => (
              <div key={i} className="grid grid-cols-[1fr_130px_100px_auto] gap-2">
                <input aria-label="Nom" className="field-input" disabled={!editable} value={x.nom} onChange={(e) => setP({ ...p, retenues: p.retenues.map((y, j) => (j === i ? { ...y, nom: e.target.value } : y)) })} />
                <select aria-label="Type" className="field-input" disabled={!editable} value={x.type} onChange={(e) => setP({ ...p, retenues: p.retenues.map((y, j) => (j === i ? { ...y, type: e.target.value as 'fixe' | 'pourcentage' } : y)) })}>
                  <option value="pourcentage">Pourcentage</option><option value="fixe">Montant fixe</option></select>
                <input aria-label="Valeur" type="number" className="field-input tabular" disabled={!editable} value={Number.isNaN(x.valeur) ? '' : x.valeur} onChange={(e) => setP({ ...p, retenues: p.retenues.map((y, j) => (j === i ? { ...y, valeur: num(e.target.value) } : y)) })} />
                {editable && <Button size="sm" variant="ghost" aria-label="Supprimer" onClick={() => setP({ ...p, retenues: p.retenues.filter((_, j) => j !== i) })}><Trash2 /></Button>}
              </div>))}</div>}
          </Card>
          <Card title="Versions">
            <ul className="space-y-2 text-sm">{versions.map((v) => <li key={v.id}><strong>v{v.version}</strong> {v.id === cur.id && <Badge tone="success">En vigueur</Badge>}<br /><span className="text-muted">{v.reason} — {formatDateTime(v.created_at)}</span></li>)}</ul>
          </Card>
        </div>
      </div>
      {confirm && <ConfirmDialog open title={`Publier la version ${cur.version + 1}`} reason="required" confirmLabel="Publier"
        message="Les prochains bulletins utiliseront ces règles. Les bulletins déjà validés ne changent pas." onClose={() => setConfirm(false)}
        onConfirm={async (reason) => { unwrap(await supabase.rpc('pay_rules_publish', { p_params: p, p_reason: reason })); toast('success', 'Règles de paie publiées'); await reload(); }} />}
    </>
  );
}
