import { Fragment, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime, formatEuro } from '@/lib/format';

interface Tranche { taux: number; jusqua: number | null; libelle: string }
interface Params {
  baremeIS: Tranche[]; baremeCot: Tranche[]; baremeCotBase: 'individuel' | 'masse'; majoration: number; majorationOffice?: number;
  majorationImpaye?: number; delaiJours: number; delaiPaiementJours?: number; exoActive: boolean; exoIS: number; exoCot: number;
  exoPeriodes: number; exoDegressif: boolean; debutSuivi?: string; [k: string]: unknown;
}
interface Version { id: string; version: number; params: Params; reason: string; source: string; created_at: string }

const SCALARS: { key: keyof Params; label: string; suffix?: string }[] = [
  { key: 'majoration', label: 'Majoration pour dépôt tardif', suffix: '%' },
  { key: 'majorationOffice', label: 'Majoration de taxation d’office', suffix: '%' },
  { key: 'majorationImpaye', label: 'Majoration pour paiement tardif', suffix: '%' },
  { key: 'delaiJours', label: 'Délai de dépôt après la fin de semaine', suffix: 'jours' },
  { key: 'delaiPaiementJours', label: 'Délai de paiement', suffix: 'jours' },
  { key: 'exoIS', label: 'Exonération d’impôt (démarrage)', suffix: '%' },
  { key: 'exoCot', label: 'Exonération de cotisations (démarrage)', suffix: '%' },
  { key: 'exoPeriodes', label: 'Durée de l’exonération', suffix: 'semaines' },
];

function BaremeTable({ rows }: { rows: Tranche[] }) {
  let prev = 0;
  return (
    <table className="w-full text-sm"><thead className="text-xs text-muted"><tr><th className="text-left">De</th><th className="text-left">Jusqu’à</th><th className="text-right">Taux</th><th className="text-left pl-3">Libellé</th></tr></thead>
      <tbody>{rows.map((t, i) => { const from = prev; prev = t.jusqua ?? prev; return (
        <tr key={i} className="border-t border-border"><td>{formatEuro(from)}</td><td>{t.jusqua == null ? '∞' : formatEuro(t.jusqua)}</td><td className="text-right">{t.taux} %</td><td className="pl-3">{t.libelle}</td></tr>); })}</tbody></table>
  );
}

export function TaxRulesPage() {
  const { can } = useAuth();
  const [editing, setEditing] = useState<Params | null>(null);
  const q = useQuery(async () => unwrap(await supabase.from('tax_rule_versions').select('*').order('version', { ascending: false })) as Version[], []);
  return (
    <>
      <PageHeader title="Règles fiscales" subtitle="Barèmes versionnés. Un changement ne modifie jamais les déclarations et bulletins déjà établis." />
      <AsyncView state={q}>{(versions) => {
        const cur = versions[0];
        if (!cur) return <EmptyState title="Aucune règle fiscale importée">Exécuter l’import de la sauvegarde (docs/MIGRATION.md).</EmptyState>;
        return (
          <div className="grid gap-6 lg:grid-cols-2">
            <Card title={<>Version en vigueur : v{cur.version} <Badge>{cur.source === 'import' ? 'importée' : 'administration'}</Badge></>}
              actions={can({ all: ['finance.rules'] }) && <Button size="sm" onClick={() => setEditing(structuredClone(cur.params))}>Publier une nouvelle version</Button>}>
              <dl className="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
                {SCALARS.map((s) => <Fragment key={String(s.key)}><dt className="text-muted">{s.label}</dt><dd className="text-right">{String(cur.params[s.key] ?? '—')} {s.suffix}</dd></Fragment>)}
                <dt className="text-muted">Exonération active / dégressive</dt><dd className="text-right">{cur.params.exoActive ? 'oui' : 'non'} / {cur.params.exoDegressif ? 'oui' : 'non'}</dd>
                <dt className="text-muted">Base des cotisations</dt><dd className="text-right">{cur.params.baremeCotBase === 'masse' ? 'masse salariale' : 'par salarié'}</dd>
                <dt className="text-muted">Début du suivi</dt><dd className="text-right">{cur.params.debutSuivi ?? '—'}</dd>
              </dl>
              <p className="mt-3 text-xs text-muted">{cur.reason} — {formatDateTime(cur.created_at)}</p>
            </Card>
            <Card title="Barème de l’impôt"><BaremeTable rows={cur.params.baremeIS} /></Card>
            <Card title="Barème des cotisations"><BaremeTable rows={cur.params.baremeCot} /></Card>
            <Card title="Historique des versions">
              <ul className="divide-y divide-border text-sm">{versions.map((v) => <li key={v.id} className="py-2">v{v.version} — {v.reason} <span className="float-right text-xs text-muted">{formatDateTime(v.created_at)}</span></li>)}</ul>
            </Card>
            {editing && <RulesEditor value={editing} onClose={() => setEditing(null)} onDone={q.reload} />}
          </div>
        );
      }}</AsyncView>
    </>
  );
}

function TrancheEditor({ label, rows, onChange }: { label: string; rows: Tranche[]; onChange: (r: Tranche[]) => void }) {
  const set = (i: number, patch: Partial<Tranche>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  return (
    <fieldset className="space-y-2"><legend className="field-label">{label}</legend>
      {rows.map((r, i) => (
        <div key={i} className="flex gap-2">
          <input aria-label="Jusqu’à" className="field-input" inputMode="numeric" placeholder="∞" value={r.jusqua ?? ''} onChange={(e) => set(i, { jusqua: e.target.value === '' ? null : Number(e.target.value) })} />
          <input aria-label="Taux" className="field-input w-24" inputMode="decimal" value={r.taux} onChange={(e) => set(i, { taux: Number(e.target.value) })} />
          <input aria-label="Libellé" className="field-input" value={r.libelle} onChange={(e) => set(i, { libelle: e.target.value })} />
          <Button size="sm" variant="ghost" aria-label="Retirer" onClick={() => onChange(rows.filter((_, j) => j !== i))}>✕</Button>
        </div>))}
      <Button size="sm" variant="secondary" onClick={() => onChange([...rows, { jusqua: null, taux: 0, libelle: '' }])}>Ajouter une tranche</Button>
    </fieldset>
  );
}

export function validateBareme(rows: Tranche[]): string | null {
  if (rows.length === 0) return 'Le barème doit contenir au moins une tranche.';
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i]!;
    if (!Number.isFinite(r.taux) || r.taux < 0 || r.taux > 100) return `Tranche ${i + 1} : taux entre 0 et 100.`;
    if (i < rows.length - 1 && r.jusqua == null) return `Tranche ${i + 1} : seule la dernière tranche peut être illimitée.`;
    if (i > 0 && r.jusqua != null && rows[i - 1]!.jusqua != null && r.jusqua <= rows[i - 1]!.jusqua!) return `Tranche ${i + 1} : seuils croissants requis.`;
  }
  if (rows[rows.length - 1]!.jusqua != null) return 'La dernière tranche doit être illimitée.';
  return null;
}

function RulesEditor({ value, onClose, onDone }: { value: Params; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [p, setP] = useState(value);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const err = validateBareme(p.baremeIS) ?? validateBareme(p.baremeCot);
  return (
    <Modal open title="Nouvelle version des règles fiscales" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!!err || !reason.trim()} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('tax_rules_publish', { p_params: p, p_reason: reason.trim() })); toast('success', 'Nouvelle version publiée'); await onDone(); onClose(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Publier</Button></>}>
      <Alert tone="warning">La nouvelle version s’appliquera aux prochaines déclarations uniquement.</Alert>
      <div className="grid gap-3 sm:grid-cols-2">
        {SCALARS.map((s) => <TextField key={String(s.key)} label={`${s.label} (${s.suffix})`} inputMode="decimal" value={String(p[s.key] ?? '')}
          onChange={(e) => setP({ ...p, [s.key]: e.target.value === '' ? undefined : Number(e.target.value) })} />)}
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.exoActive} onChange={(e) => setP({ ...p, exoActive: e.target.checked })} /> Exonération de démarrage active</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={p.exoDegressif} onChange={(e) => setP({ ...p, exoDegressif: e.target.checked })} /> Exonération dégressive</label>
      <SelectField label="Base des cotisations" value={p.baremeCotBase} onChange={(e) => setP({ ...p, baremeCotBase: e.target.value as Params['baremeCotBase'] })}>
        <option value="individuel">Par salarié</option><option value="masse">Masse salariale</option>
      </SelectField>
      <TrancheEditor label="Barème de l’impôt (seuil, taux %, libellé)" rows={p.baremeIS} onChange={(r) => setP({ ...p, baremeIS: r })} />
      <TrancheEditor label="Barème des cotisations" rows={p.baremeCot} onChange={(r) => setP({ ...p, baremeCot: r })} />
      {err && <Alert tone="danger">{err}</Alert>}
      <TextArea label="Motif" required value={reason} onChange={(e) => setReason(e.target.value)} />
    </Modal>
  );
}
