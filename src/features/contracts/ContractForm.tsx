import { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, FileText, Sparkles } from 'lucide-react';
import type { MappingEntry } from '@shared/contract.ts';
import { SOURCE_FIELDS } from '@shared/contractFile.ts';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Contract, ContractFileTemplate, ContractFileTemplateVersion } from '@/types/db';
import { installOfficialTemplate, OFFICIAL_FILE, OFFICIAL_NAME } from './officialTemplate';

type Data = Record<string, string | number | null>;
type Mode = { kind: 'create'; agentId: string; contractKind: Contract['kind']; parentId?: string } | { kind: 'draft'; contractId: string } | { kind: 'revise'; contractId: string };

// -----------------------------------------------------------------------------
// Champs du formulaire : chaque information que le modèle utilise devient un
// champ, pré-rempli quand elle est connue, avec une liste quand c'est possible.
// -----------------------------------------------------------------------------
type ListKey = 'types' | 'postes' | 'services' | 'agents' | 'heures' | 'essai' | 'horaires';
interface Spec { label: string; group: 'Salarié' | 'Poste' | 'Contrat'; input: 'text' | 'date' | 'number' | 'select' | 'combo' | 'textarea'; list?: ListKey; optional?: boolean; step?: string }
export const FIELD_SPECS: Record<string, Spec> = {
  nom: { label: 'Nom et prénom', group: 'Salarié', input: 'text' },
  naissance: { label: 'Date de naissance', group: 'Salarié', input: 'date' },
  adresse: { label: 'Adresse', group: 'Salarié', input: 'text' },
  telephone: { label: 'Téléphone', group: 'Salarié', input: 'text' },
  email: { label: 'Adresse électronique', group: 'Salarié', input: 'text' },
  discordId: { label: 'Identifiant Discord', group: 'Salarié', input: 'text' },
  type: { label: 'Type de contrat', group: 'Contrat', input: 'select', list: 'types' },
  poste: { label: 'Intitulé du poste', group: 'Poste', input: 'combo', list: 'postes' },
  service: { label: 'Service d’affectation', group: 'Poste', input: 'select', list: 'services' },
  superieur: { label: 'Supérieur hiérarchique direct', group: 'Poste', input: 'select', list: 'agents' },
  taux: { label: 'Taux horaire brut (€)', group: 'Contrat', input: 'number', step: '1' },
  heures: { label: 'Heures par semaine', group: 'Contrat', input: 'combo', list: 'heures' },
  essai: { label: 'Période d’essai', group: 'Contrat', input: 'combo', list: 'essai' },
  horaires: { label: 'Horaires de service', group: 'Contrat', input: 'combo', list: 'horaires' },
  priseFonctions: { label: 'Date de prise de fonctions', group: 'Contrat', input: 'date' },
  fin: { label: 'Date de fin (CDD)', group: 'Contrat', input: 'date', optional: true },
  dateSignature: { label: 'Date de signature', group: 'Contrat', input: 'date' },
  objet: { label: 'Objet de l’avenant', group: 'Contrat', input: 'textarea' },
};
const BUILTIN_KEYS = ['type', 'poste', 'service', 'superieur', 'taux', 'heures', 'essai', 'horaires', 'priseFonctions', 'fin'];
const STATIC_LISTS: Partial<Record<ListKey, string[]>> = {
  types: ['CDI', 'CDD', 'Stage', 'Vacation'],
  heures: ['5', '10', '15', '20', '25', '30', '35'],
  essai: ['Aucune', 'Une semaine', 'Deux semaines', 'Un mois'],
  horaires: ['21H – 23H', '20H – 22H', '22H – 00H', '19H – 23H'],
};
const AUTO_LABEL: Record<string, string> = Object.fromEntries(SOURCE_FIELDS.map((f) => [f.key, f.label]));

/** Informations d'un modèle fichier : saisies du formulaire, champs automatiques. */
export function formPlan(mapping: Record<string, MappingEntry> | null | undefined, isAmend: boolean) {
  const keys: string[] = [];
  const auto: string[] = [];
  const saisies: { key: string; label: string }[] = [];
  if (!mapping) keys.push(...BUILTIN_KEYS);
  else {
    for (const e of Object.values(mapping)) {
      if (e.source === 'champ') (FIELD_SPECS[e.key] ? keys : auto).push(e.key);
      else if (e.source === 'saisie' && !saisies.some((s) => s.key === e.key)) saisies.push({ key: e.key, label: e.label });
    }
  }
  // Toujours demandés : identité, type et poste (obligatoires pour tout contrat).
  for (const k of ['nom', 'type', 'poste', ...(isAmend ? ['objet'] : [])]) if (!keys.includes(k)) keys.push(k);
  const uniq = [...new Set(keys)].filter((k) => isAmend || k !== 'objet');
  return { keys: uniq, auto: [...new Set(auto)], saisies };
}

type FileChoice = ContractFileTemplateVersion & { name: string };
async function loadFileTemplates(): Promise<FileChoice[]> {
  const [t, v] = await Promise.all([supabase.from('contract_file_templates').select('*').is('archived_at', null).order('name'),
    supabase.from('contract_file_template_versions').select('*').order('version', { ascending: false })]);
  const versions = unwrap(v) as ContractFileTemplateVersion[];
  return (unwrap(t) as ContractFileTemplate[]).flatMap((tpl) => {
    const last = versions.find((x) => x.template_id === tpl.id);
    return last ? [{ ...last, name: tpl.name }] : [];
  });
}

/** Listes proposées : services, grades et postes, agents en poste. */
async function loadLists(): Promise<Record<ListKey, string[]>> {
  const [s, g, a] = await Promise.all([
    supabase.from('services').select('name, active').order('sort_order'),
    supabase.from('grades').select('name, active, rank').order('rank', { ascending: false }),
    supabase.from('agents').select('first_name, last_name, position, departure_date, removed_at').order('last_name'),
  ]);
  const services = ((s.data ?? []) as { name: string; active: boolean }[]).filter((x) => x.active !== false).map((x) => x.name);
  const grades = ((g.data ?? []) as { name: string; active: boolean }[]).filter((x) => x.active !== false).map((x) => x.name);
  const agents = ((a.data ?? []) as { first_name: string; last_name: string; position: string | null; departure_date: string | null; removed_at: string | null }[])
    .filter((x) => !x.departure_date && !x.removed_at);
  return {
    types: STATIC_LISTS.types!, heures: STATIC_LISTS.heures!, essai: STATIC_LISTS.essai!, horaires: STATIC_LISTS.horaires!,
    services, agents: agents.map((x) => `${x.first_name} ${x.last_name.toUpperCase()}`),
    postes: [...new Set([...grades, ...agents.map((x) => x.position ?? '').filter(Boolean)])].sort((x, y) => x.localeCompare(y, 'fr')),
  };
}

export function ContractForm({ mode, initial, fileMapping, onClose, onSaved }: {
  mode: Mode; initial: Data; fileMapping?: Record<string, MappingEntry> | null; onClose: () => void; onSaved: (id: string) => Promise<void> | void;
}) {
  const toast = useToast();
  const { can } = useAuth();
  const [d, setD] = useState<Data>(initial);
  const [templates, setTemplates] = useState<FileChoice[] | null>(null);
  const [lists, setLists] = useState<Record<ListKey, string[]> | null>(null);
  const [fileTpl, setFileTpl] = useState('');
  const [loadingTpl, setLoadingTpl] = useState(false);
  const isAmend = mode.kind === 'create' && mode.contractKind !== 'contrat';
  const knownOf = (x: Data) => new Set(Object.entries(x).filter(([, v]) => v != null && v !== '').map(([k]) => k));
  const [known, setKnown] = useState(() => knownOf(initial));

  async function chooseTemplate(id: string) {
    if (mode.kind !== 'create') return;
    setFileTpl(id); setLoadingTpl(true);
    try {
      const pre = unwrap(await supabase.rpc('contract_prefill', { p_agent: mode.agentId, p_file_template: id || null })) as Data;
      delete pre._tauxSource;
      setKnown(knownOf(pre));
      setD((cur) => ({ ...pre, ...(cur.objet != null ? { objet: cur.objet } : {}) }));
    } catch (e) { toast('danger', errorMessage(e)); } finally { setLoadingTpl(false); }
  }

  useEffect(() => {
    loadLists().then(setLists).catch(() => setLists(null));
    if (mode.kind !== 'create') return;
    (async () => {
      let list = await loadFileTemplates();
      // Un nouveau contrat part toujours du contrat de travail officiel (PDF) :
      // installé automatiquement la première fois, mis à jour si l'ancienne
      // version (Word) est encore en place. Les contrats existants gardent la leur.
      let official = list.find((t) => t.name === OFFICIAL_NAME);
      if ((!official || official.file_name !== OFFICIAL_FILE) && mode.contractKind === 'contrat' && can({ all: ['rh.contracts'] })) {
        setInstalling(true);
        try { await installOfficialTemplate(official?.template_id ?? null); list = await loadFileTemplates(); official = list.find((t) => t.name === OFFICIAL_NAME); }
        catch (e) { toast('danger', `Installation du contrat de travail officiel impossible : ${errorMessage(e)}`); }
        finally { setInstalling(false); }
      }
      setTemplates(list);
      if (official && mode.contractKind === 'contrat') await chooseTemplate(official.id);
    })().catch(() => setTemplates([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode.kind]);

  const chosen = templates?.find((t) => t.id === fileTpl);
  const mapping = mode.kind === 'create' ? chosen?.mapping : fileMapping;
  const plan = useMemo(() => formPlan(mapping, isAmend || String(d.objet ?? '') !== ''), [mapping, isAmend, d.objet]);
  const visible = plan.keys.filter((k) => k !== 'fin' || String(d.type ?? '') === 'CDD' || d.fin);

  const [countersign, setCountersign] = useState(mode.kind === 'create' ? mode.contractKind === 'contrat' : true);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const missing = useMemo(() => [
    ...visible.filter((k) => !FIELD_SPECS[k]?.optional && String(d[k] ?? '').trim() === '').map((k) => FIELD_SPECS[k]?.label ?? k),
    ...plan.saisies.filter((s) => String(d[s.key] ?? '').trim() === '').map((s) => s.label),
  ], [visible, plan.saisies, d]);
  const errors = useMemo(() => {
    const e: string[] = [];
    if (missing.length) e.push(`À remplir : ${missing.join(', ')}`);
    if (d.taux != null && d.taux !== '' && (Number.isNaN(Number(d.taux)) || Number(d.taux) < 0)) e.push('Taux invalide');
    if (d.heures != null && d.heures !== '' && (Number.isNaN(Number(d.heures)) || Number(d.heures) < 0 || Number(d.heures) > 168)) e.push('Heures invalides');
    if (mode.kind === 'revise' && !reason.trim()) e.push('Motif de la correction obligatoire');
    return e;
  }, [missing, d, mode.kind, reason]);

  const clean = (): Data => Object.fromEntries(Object.entries(d)
    .filter(([, v]) => v !== '' && v != null)
    .map(([k, v]) => [k, k === 'taux' || k === 'heures' ? Number(v) : v]));
  const set = (k: string, v: string) => setD((cur) => ({ ...cur, [k]: v }));

  function field(k: string) {
    const s = FIELD_SPECS[k]!;
    const value = d[k] == null ? '' : String(d[k]);
    const prefilled = known.has(k) && value !== '';
    const hint = prefilled ? 'Rempli automatiquement — modifiable' : s.optional ? 'Facultatif' : undefined;
    const common = { label: s.label, required: !s.optional, value, hint };
    const options = s.list && lists ? lists[s.list] : STATIC_LISTS[s.list as ListKey] ?? [];
    if (s.input === 'textarea') return <div key={k} className="sm:col-span-2"><TextArea {...common} onChange={(e) => set(k, e.target.value)} /></div>;
    if (s.input === 'select') {
      const opts = value && !options.includes(value) ? [value, ...options] : options;
      return (
        <SelectField key={k} {...common} onChange={(e) => set(k, e.target.value)}>
          <option value="">— Choisir —</option>
          {opts.map((o) => <option key={o} value={o}>{o}</option>)}
        </SelectField>);
    }
    if (s.input === 'combo') {
      return (
        <div key={k}>
          <TextField {...common} list={`cf-${k}`} inputMode={k === 'heures' ? 'numeric' : undefined} onChange={(e) => set(k, e.target.value)} />
          <datalist id={`cf-${k}`}>{options.map((o) => <option key={o} value={o} />)}</datalist>
        </div>);
    }
    return <TextField key={k} {...common} type={s.input} step={s.step} onChange={(e) => set(k, e.target.value)} />;
  }

  const title = mode.kind === 'revise' ? 'Corriger le contrat (nouvelle version)' : mode.kind === 'draft' ? 'Modifier le brouillon'
    : mode.contractKind === 'avenant' ? 'Nouvel avenant' : mode.contractKind === 'renouvellement' ? 'Renouvellement' : 'Nouveau contrat';
  const groups = (['Salarié', 'Poste', 'Contrat'] as const).map((g) => ({ g, keys: visible.filter((k) => FIELD_SPECS[k]?.group === g) })).filter((x) => x.keys.length);
  const officialMissing = mode.kind === 'create' && templates !== null && !templates.some((t) => t.name === OFFICIAL_NAME);

  return (
    <Modal open size="lg" title={title} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button loading={busy} disabled={errors.length > 0 || loadingTpl} onClick={async () => {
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
      <div className="space-y-4">
        {mode.kind === 'revise' && <Alert tone="info">La version actuelle reste conservée. L’agent devra lire et signer la nouvelle version.</Alert>}
        {installing && <Alert tone="info">Installation du contrat de travail officiel…</Alert>}
        {officialMissing && !installing && can({ all: ['rh.contracts'] }) && (
          <Alert tone="info">
            <p>Le contrat de travail officiel (Word à balises) n’est pas encore installé.</p>
            <Button size="sm" className="mt-2" loading={installing} onClick={async () => {
              setInstalling(true);
              try { const id = await installOfficialTemplate(); const list = await loadFileTemplates(); setTemplates(list); await chooseTemplate(id); toast('success', 'Contrat de travail officiel installé'); }
              catch (e) { toast('danger', errorMessage(e)); } finally { setInstalling(false); }
            }}><Sparkles /> Utiliser le contrat de travail officiel</Button>
          </Alert>)}
        {mode.kind === 'create' && templates && templates.length > 0 && (
          <SelectField label="Modèle du document" value={fileTpl} disabled={loadingTpl} onChange={(e) => chooseTemplate(e.target.value)}
            hint={chosen ? `Document ${chosen.format.toUpperCase()} (version ${chosen.version}) : le formulaire contient les balises de ce modèle.` : 'Modèle intégré (articles rédigés dans le site), document PDF.'}>
            <option value="">Modèle intégré (PDF)</option>
            {templates.map((t) => <option key={t.id} value={t.id}>{t.name} — {t.format.toUpperCase()}</option>)}
          </SelectField>)}

        {groups.map(({ g, keys }) => (
          <fieldset key={g} className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-muted">{g === 'Salarié' ? 'Le salarié' : g === 'Poste' ? 'Le poste' : 'Le contrat'}</legend>
            <div className="grid gap-3 sm:grid-cols-2">{keys.map(field)}</div>
          </fieldset>))}
        {plan.saisies.length > 0 && (
          <fieldset className="space-y-2">
            <legend className="text-xs font-semibold uppercase tracking-wide text-muted">Propre au modèle</legend>
            <div className="grid gap-3 sm:grid-cols-2">{plan.saisies.map((s) => (
              <TextField key={s.key} label={s.label} required value={d[s.key] == null ? '' : String(d[s.key])} onChange={(e) => set(s.key, e.target.value)} />))}</div>
          </fieldset>)}
        {plan.auto.length > 0 && (
          <div className="rounded-lg bg-surface-2 p-3 text-sm">
            <p className="flex items-center gap-1.5 font-medium"><FileText className="h-4 w-4" /> Rempli automatiquement dans le document</p>
            <ul className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-muted">
              {plan.auto.map((k) => <li key={k} className="flex items-center gap-1"><CheckCircle2 className="h-3.5 w-3.5 text-success" />{AUTO_LABEL[k] ?? k}</li>)}
            </ul>
          </div>)}

        {mode.kind === 'create' && (
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={countersign} onChange={(e) => setCountersign(e.target.checked)} /> Contre-signature de la Préfecture requise</label>)}
        {mode.kind === 'revise' && <TextArea label="Motif de la correction" required value={reason} onChange={(e) => setReason(e.target.value)} />}
        {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Modal>
  );
}
