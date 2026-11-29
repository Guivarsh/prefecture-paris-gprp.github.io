import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Contract } from '@/types/db';

type Data = Record<string, string | number | null>;
type Mode = { kind: 'create'; agentId: string; contractKind: Contract['kind']; parentId?: string } | { kind: 'draft'; contractId: string } | { kind: 'revise'; contractId: string };

const EDITABLE: { key: string; label: string; type?: string; full?: boolean }[] = [
  { key: 'poste', label: 'Poste' }, { key: 'service', label: 'Service' }, { key: 'superieur', label: 'Supérieur hiérarchique' },
  { key: 'taux', label: 'Taux horaire (€)', type: 'number' }, { key: 'heures', label: 'Heures hebdomadaires', type: 'number' },
  { key: 'essai', label: 'Période d’essai' }, { key: 'horaires', label: 'Horaires' },
  { key: 'priseFonctions', label: 'Prise de fonctions', type: 'date' }, { key: 'fin', label: 'Date de fin (CDD)', type: 'date' },
];

/** Création / édition d'un contrat. Les données d'identité viennent de la fiche agent. */
export function ContractForm({ mode, initial, onClose, onSaved }: { mode: Mode; initial: Data; onClose: () => void; onSaved: (id: string) => Promise<void> | void }) {
  const toast = useToast();
  const [d, setD] = useState<Data>(initial);
  const [countersign, setCountersign] = useState(mode.kind === 'create' ? mode.contractKind === 'contrat' : true);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const isAmend = mode.kind === 'create' && mode.contractKind !== 'contrat';
  const errors = useMemo(() => {
    const e: string[] = [];
    if (!String(d.nom ?? '').trim()) e.push('Nom manquant (fiche agent)');
    if (!String(d.poste ?? '').trim()) e.push('Poste obligatoire');
    if (!String(d.type ?? '').trim()) e.push('Type de contrat obligatoire');
    if (d.taux != null && d.taux !== '' && (Number.isNaN(Number(d.taux)) || Number(d.taux) < 0)) e.push('Taux invalide');
    if (d.heures != null && d.heures !== '' && (Number.isNaN(Number(d.heures)) || Number(d.heures) < 0 || Number(d.heures) > 168)) e.push('Heures invalides');
    if (isAmend && !String(d.objet ?? '').trim()) e.push('Objet de l’avenant obligatoire');
    if (mode.kind === 'revise' && !reason.trim()) e.push('Motif de la correction obligatoire');
    return e;
  }, [d, isAmend, mode.kind, reason]);

  const clean = (): Data => Object.fromEntries(Object.entries(d)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => [k, k === 'taux' || k === 'heures' ? Number(v) : v]));

  const title = mode.kind === 'revise' ? 'Corriger le contrat (nouvelle version)' : mode.kind === 'draft' ? 'Modifier le brouillon'
    : mode.contractKind === 'avenant' ? 'Nouvel avenant' : mode.contractKind === 'renouvellement' ? 'Renouvellement' : 'Nouveau contrat';

  return (
    <Modal open size="lg" title={title} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          let id: string;
          if (mode.kind === 'create') {
            id = unwrap(await supabase.rpc('contract_create', { p_agent: mode.agentId, p_data: clean(), p_kind: mode.contractKind,
              p_parent: mode.parentId ?? null, p_requires_countersign: countersign })) as string;
          } else if (mode.kind === 'draft') {
            unwrap(await supabase.rpc('contract_update_draft', { p_contract: mode.contractId, p_data: clean() })); id = mode.contractId;
          } else {
            unwrap(await supabase.rpc('contract_revise', { p_contract: mode.contractId, p_data: clean(), p_reason: reason.trim() })); id = mode.contractId;
          }
          toast('success', mode.kind === 'revise' ? 'Nouvelle version présentée à l’agent' : 'Contrat enregistré');
          await onSaved(id); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>{mode.kind === 'revise' ? 'Présenter la nouvelle version' : 'Enregistrer le brouillon'}</Button></>}>
      {mode.kind === 'revise' && <Alert tone="info">La version actuelle reste conservée. L’agent devra lire et signer la nouvelle version.</Alert>}
      <div className="rounded-lg bg-surface-2 p-3 text-sm">
        <p className="font-medium">{String(d.nom ?? '')}</p>
        <p className="text-muted">Identité et coordonnées reprises de la fiche agent (Discord {String(d.discordId ?? '—')}).</p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Type de contrat" required value={String(d.type ?? '')} onChange={(e) => setD({ ...d, type: e.target.value })}>
          <option value="CDI">CDI</option><option value="CDD">CDD</option><option value="Stage">Stage</option><option value="Vacation">Vacation</option>
        </SelectField>
        {EDITABLE.map((f) => (
          <TextField key={f.key} label={f.label} type={f.type ?? 'text'} required={f.key === 'poste'} value={d[f.key] == null ? '' : String(d[f.key])}
            onChange={(e) => setD({ ...d, [f.key]: e.target.value })} />))}
      </div>
      {isAmend && <TextArea label="Objet de l’avenant" required value={String(d.objet ?? '')} onChange={(e) => setD({ ...d, objet: e.target.value })} />}
      {mode.kind === 'create' && (
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={countersign} onChange={(e) => setCountersign(e.target.checked)} /> Contre-signature de la Préfecture requise</label>)}
      {mode.kind === 'revise' && <TextArea label="Motif de la correction" required value={reason} onChange={(e) => setReason(e.target.value)} />}
      {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}
