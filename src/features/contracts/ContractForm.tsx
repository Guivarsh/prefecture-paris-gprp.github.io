import { useEffect, useMemo, useState } from 'react';
import type { MappingEntry } from '@shared/contract.ts';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Contract, ContractFileTemplate, ContractFileTemplateVersion } from '@/types/db';

type Data = Record<string, string | number | null>;
type Mode = { kind: 'create'; agentId: string; contractKind: Contract['kind']; parentId?: string } | { kind: 'draft'; contractId: string } | { kind: 'revise'; contractId: string };

const EDITABLE: { key: string; label: string; type?: string; full?: boolean }[] = [
  { key: 'poste', label: 'Poste' }, { key: 'service', label: 'Service' }, { key: 'superieur', label: 'Supérieur hiérarchique' },
  { key: 'taux', label: 'Taux horaire (€)', type: 'number' }, { key: 'heures', label: 'Heures hebdomadaires', type: 'number' },
  { key: 'essai', label: 'Période d’essai' }, { key: 'horaires', label: 'Horaires' },
  { key: 'priseFonctions', label: 'Prise de fonctions', type: 'date' }, { key: 'fin', label: 'Date de fin (CDD)', type: 'date' },
];

/** Création / édition d'un contrat. Les données d'identité viennent de la fiche agent. */
type FileChoice = ContractFileTemplateVersion & { name: string };

/** Derniers modèles fichiers actifs (Word, odt, PDF) proposés à la création. */
async function loadFileTemplates(): Promise<FileChoice[]> {
  const [t, v] = await Promise.all([supabase.from('contract_file_templates').select('*').is('archived_at', null).order('name'),
    supabase.from('contract_file_template_versions').select('*').order('version', { ascending: false })]);
  const versions = unwrap(v) as ContractFileTemplateVersion[];
  return (unwrap(t) as ContractFileTemplate[]).flatMap((tpl) => {
    const last = versions.find((x) => x.template_id === tpl.id);
    return last ? [{ ...last, name: tpl.name }] : [];
  });
}

export function ContractForm({ mode, initial, fileMapping, onClose, onSaved }: {
  mode: Mode; initial: Data; fileMapping?: Record<string, MappingEntry> | null; onClose: () => void; onSaved: (id: string) => Promise<void> | void;
}) {
  const toast = useToast();
  const [d, setD] = useState<Data>(initial);
  const [templates, setTemplates] = useState<FileChoice[]>([]);
  const [fileTpl, setFileTpl] = useState('');
  const [loadingTpl, setLoadingTpl] = useState(false);
  useEffect(() => { if (mode.kind === 'create') loadFileTemplates().then(setTemplates).catch(() => setTemplates([])); }, [mode.kind]);
  const chosen = templates.find((t) => t.id === fileTpl);
  // Saisies libres définies par le modèle fichier (balises propres au document).
  const saisies = Object.values((mode.kind === 'create' ? chosen?.mapping : fileMapping) ?? {})
    .filter((e): e is Extract<MappingEntry, { source: 'saisie' }> => e.source === 'saisie')
    .filter((e, i, all) => all.findIndex((x) => x.key === e.key) === i);
  async function chooseTemplate(id: string) {
    if (mode.kind !== 'create') return;
    setFileTpl(id); setLoadingTpl(true);
    try {
      const pre = unwrap(await supabase.rpc('contract_prefill', { p_agent: mode.agentId, p_file_template: id || null })) as Data;
      delete pre._tauxSource;
      setD((cur) => ({ ...pre, ...(cur.objet != null ? { objet: cur.objet } : {}) }));
    } catch (e) { toast('danger', errorMessage(e)); } finally { setLoadingTpl(false); }
  }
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
              p_parent: mode.parentId ?? null, p_requires_countersign: countersign, p_file_template: fileTpl || null })) as string;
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
      {mode.kind === 'create' && templates.length > 0 && (
        <SelectField label="Modèle du document" value={fileTpl} disabled={loadingTpl} onChange={(e) => chooseTemplate(e.target.value)}
          hint={chosen ? `Fichier ${chosen.format.toUpperCase()} (v${chosen.version}) : ses valeurs par défaut ont été appliquées au formulaire.` : 'Modèle intégré (articles rédigés dans le site), document PDF.'}>
          <option value="">Modèle intégré (PDF)</option>
          {templates.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.format.toUpperCase()}</option>)}
        </SelectField>)}
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Type de contrat" required value={String(d.type ?? '')} onChange={(e) => setD({ ...d, type: e.target.value })}>
          <option value="CDI">CDI</option><option value="CDD">CDD</option><option value="Stage">Stage</option><option value="Vacation">Vacation</option>
        </SelectField>
        {EDITABLE.map((f) => (
          <TextField key={f.key} label={f.label} type={f.type ?? 'text'} required={f.key === 'poste'} value={d[f.key] == null ? '' : String(d[f.key])}
            onChange={(e) => setD({ ...d, [f.key]: e.target.value })} />))}
        {saisies.map((f) => (
          <TextField key={f.key} label={f.label} value={d[f.key] == null ? '' : String(d[f.key])} hint="Information propre au modèle"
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
