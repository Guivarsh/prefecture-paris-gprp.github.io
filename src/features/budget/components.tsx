import { useEffect, useMemo, useState } from 'react';
import { FileImage, Plus, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { Alert, Badge } from '@/components/ui/Feedback';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime, formatEuro } from '@/lib/format';
import { documentUrl, kickDocuments, lineTotal, URGENCY, type BudgetDocument, type Envelope, type Line, type OverviewAccount, type Urgency } from './api';

const toInt = (s: string) => (s.trim() === '' ? NaN : Number(s.replace(/[\s\u202f\u00a0]/g, '')));

export function UrgencyBadge({ u }: { u: Urgency }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-semibold ${URGENCY[u].badge}`}>
    <span className={`h-2 w-2 rounded-full ${URGENCY[u].dot}`} aria-hidden />{URGENCY[u].label}</span>;
}

export function Amount({ value, className = '' }: { value: number; className?: string }) {
  return <span className={`tabular font-mono ${value < 0 ? 'text-danger' : ''} ${className}`}>{formatEuro(value)}</span>;
}

/** Ajouter / retirer des fonds, transférer vers un autre compte, répartir entre enveloppes. */
export function FundsModal({ mode, account, accounts, onClose, onDone }: {
  mode: 'add' | 'remove' | 'transfer'; account: OverviewAccount; accounts: OverviewAccount[]; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [from, setFrom] = useState('');
  const [toAcc, setToAcc] = useState(account.id);
  const [to, setTo] = useState('');
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [overdraft, setOverdraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const target = accounts.find((a) => a.id === toAcc) ?? account;
  const envOptions = (a: OverviewAccount) => [<option key="" value="">Non réparti</option>, ...a.envelopes.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)];
  const balanceOf = (a: OverviewAccount, env: string) => (env ? a.envelopes.find((e) => e.id === env)?.balance ?? 0 : a.unallocated);
  const n = toInt(amount);
  const valid = Number.isInteger(n) && n > 0 && (mode === 'transfer' || label.trim().length >= 2);
  const title = mode === 'add' ? `Ajouter des fonds — ${account.name}` : mode === 'remove' ? `Retirer des fonds — ${account.name}` : `Transférer / répartir — ${account.name}`;
  return (
    <Modal open title={title} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          if (mode === 'transfer') unwrap(await supabase.rpc('budget_transfer', { p_from_account: account.id, p_from_envelope: from || null, p_to_account: toAcc, p_to_envelope: to || null,
            p_amount: n, p_label: label.trim() || null, p_allow_overdraft: overdraft }));
          else unwrap(await supabase.rpc('budget_adjust', { p_account: account.id, p_envelope: from || null, p_amount: mode === 'add' ? n : -n, p_label: label.trim(), p_allow_overdraft: overdraft }));
          toast('success', 'Mouvement enregistré'); await onDone(); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Valider</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label={mode === 'add' ? 'Vers l’enveloppe' : 'Depuis l’enveloppe'} value={from} onChange={(e) => setFrom(e.target.value)}
          hint={mode !== 'add' ? `Disponible : ${formatEuro(balanceOf(account, from))}` : undefined}>{envOptions(account)}</SelectField>
        <TextField label="Montant (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </div>
      {mode === 'transfer' && (
        <div className="grid gap-3 sm:grid-cols-2">
          <SelectField label="Vers le compte" value={toAcc} onChange={(e) => { setToAcc(e.target.value); setTo(''); }}>
            {accounts.map((a) => <option key={a.id} value={a.id}>{a.name}{a.id === account.id ? ' (même compte : répartition)' : ''}</option>)}
          </SelectField>
          <SelectField label="Enveloppe de destination" value={to} onChange={(e) => setTo(e.target.value)}>{envOptions(target)}</SelectField>
        </div>)}
      <TextField label={mode === 'transfer' ? 'Libellé (facultatif)' : 'Libellé'} required={mode !== 'transfer'} value={label} onChange={(e) => setLabel(e.target.value)}
        placeholder={mode === 'add' ? 'Dotation, recette exceptionnelle…' : mode === 'remove' ? 'Dépense, reprise de crédits…' : 'Enveloppe de décembre…'} maxLength={200} />
      {mode !== 'add' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overdraft} onChange={(e) => setOverdraft(e.target.checked)} /> Autoriser un solde négatif</label>}
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}

/** Saisie d'une demande de moyens (service) : articles, priorité, justification. */
export function RequestForm({ accountId, accountName, onClose, onDone }: { accountId: string; accountName: string; onClose: () => void; onDone: (id: string) => Promise<void> | void }) {
  const toast = useToast();
  const [lines, setLines] = useState<{ designation: string; quantite: string; prix: string }[]>([{ designation: '', quantite: '1', prix: '' }]);
  const [nature, setNature] = useState('equipement');
  const [urgency, setUrgency] = useState<Urgency>('normale');
  const [justification, setJustification] = useState('');
  const [busy, setBusy] = useState(false);
  const parsed: Line[] = lines.map((l) => ({ designation: l.designation.trim(), quantite: toInt(l.quantite), prixUnitaire: toInt(l.prix) }));
  const errors = useMemo(() => {
    const e: string[] = [];
    parsed.forEach((l, i) => {
      if (!l.designation) e.push(`Article ${i + 1} : désignation requise`);
      if (!Number.isInteger(l.quantite) || l.quantite <= 0) e.push(`Article ${i + 1} : quantité entière positive`);
      if (!Number.isInteger(l.prixUnitaire) || l.prixUnitaire < 0) e.push(`Article ${i + 1} : prix entier positif`);
    });
    return e;
  }, [parsed]);
  const total = errors.length ? null : lineTotal(parsed);
  return (
    <Modal open size="lg" title={`Nouvelle demande de moyens — ${accountName}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={async () => {
        setBusy(true);
        try {
          const id = unwrap(await supabase.rpc('budget_request_create', { p_account: accountId, p_nature: nature, p_urgency: urgency, p_justification: justification || null,
            p_lines: parsed, p_object: null })) as string;
          void kickDocuments();
          toast('success', 'Demande envoyée aux finances'); await onDone(id); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Envoyer la demande</Button></>}>
      <fieldset>
        <legend className="field-label">Ce dont le service a besoin</legend>
        <div className="space-y-2">
          {lines.map((l, i) => (
            <div key={i} className="grid grid-cols-[1fr_80px_120px_auto] items-center gap-2">
              <input aria-label={`Article ${i + 1}`} className="field-input" placeholder="Article (ex. Radios)" value={l.designation} maxLength={120}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, designation: e.target.value } : x)))} />
              <input aria-label={`Quantité ${i + 1}`} className="field-input" inputMode="numeric" placeholder="Qté" value={l.quantite}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, quantite: e.target.value } : x)))} />
              <input aria-label={`Prix unitaire ${i + 1}`} className="field-input" inputMode="numeric" placeholder="Prix / unité €" value={l.prix}
                onChange={(e) => setLines(lines.map((x, j) => (j === i ? { ...x, prix: e.target.value } : x)))} />
              <Button variant="ghost" size="sm" aria-label="Retirer l’article" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 /></Button>
            </div>))}
        </div>
        <Button className="mt-2" size="sm" variant="secondary" onClick={() => setLines([...lines, { designation: '', quantite: '1', prix: '' }])}><Plus /> Ajouter un article</Button>
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Nature" value={nature} onChange={(e) => setNature(e.target.value)}>
          <option value="equipement">Équipement & moyens</option><option value="vehicule">Véhicules</option><option value="salaires">Salaires</option><option value="autre">Autre</option>
        </SelectField>
        <fieldset>
          <legend className="field-label">Priorité <span className="text-danger">*</span></legend>
          <div className="flex gap-2">{(['normale', 'prioritaire', 'urgente'] as Urgency[]).map((u) => (
            <label key={u} className={`flex flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-lg border px-2 py-2 text-sm ${urgency === u ? URGENCY[u].badge + ' font-semibold' : 'border-border'}`}>
              <input type="radio" name="urgence" className="sr-only" checked={urgency === u} onChange={() => setUrgency(u)} />
              <span className={`h-2.5 w-2.5 rounded-full ${URGENCY[u].dot}`} aria-hidden />{URGENCY[u].label}</label>))}
          </div>
        </fieldset>
      </div>
      <TextArea label="Justification" rows={3} value={justification} onChange={(e) => setJustification(e.target.value)} maxLength={2000}
        placeholder="Pourquoi ces moyens sont nécessaires (effectifs concernés, missions…)" />
      <div className="flex items-center justify-between rounded-lg border border-border p-3">
        <span className="font-semibold">Montant demandé</span><span className="text-xl font-bold">{total == null ? '—' : <Amount value={total} />}</span>
      </div>
      {errors.length > 0 && lines.some((l) => l.designation || l.prix) && <Alert tone="warning"><ul className="list-disc pl-4">{errors.slice(0, 4).map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
    </Modal>
  );
}

/** Archive des bulletins (images) d'une demande ou d'un compte. */
export function DocumentsList({ docs }: { docs: BudgetDocument[] }) {
  const [urls, setUrls] = useState<Record<string, string>>({});
  useEffect(() => {
    let off = false;
    Promise.all(docs.filter((d) => d.path).map(async (d) => [d.id, await documentUrl(d.path!)] as const)).then((r) => {
      if (!off) setUrls(Object.fromEntries(r.filter(([, u]) => u)) as Record<string, string>);
    });
    return () => { off = true; };
  }, [docs]);
  if (docs.length === 0) return <p className="text-sm text-muted">Aucun bulletin.</p>;
  const label = { demande: 'Demande de moyens', decision: 'Décision budgétaire', etat_paye: 'État de paye' } as const;
  return (
    <ul className="grid gap-3 sm:grid-cols-2">{docs.map((d) => (
      <li key={d.id} className="overflow-hidden rounded-lg border border-border">
        {urls[d.id] ? <a href={urls[d.id]} target="_blank" rel="noopener noreferrer" title="Ouvrir en grand"><img src={urls[d.id]} alt={`${label[d.kind]} ${d.ref}`} className="block max-h-72 w-full bg-white object-contain object-top" loading="lazy" /></a>
          : <div className="flex h-32 items-center justify-center bg-surface-2 text-sm text-muted"><FileImage className="mr-2 h-4 w-4" />
            {d.status === 'failed' ? `Échec de production : ${d.error ?? ''}` : 'Bulletin en cours de production…'}</div>}
        <div className="flex items-center justify-between gap-2 px-3 py-2 text-xs">
          <span className="font-medium">{label[d.kind]} · <span className="font-mono">{d.ref}</span></span>
          <span className="text-muted">{formatDateTime(d.created_at)}</span>
        </div>
      </li>))}
    </ul>
  );
}

export function EnvelopeBar({ envelopes, unallocated }: { envelopes: Envelope[]; unallocated: number }) {
  const parts = [...envelopes.filter((e) => e.balance > 0).map((e) => ({ name: e.name, v: e.balance, kind: e.kind })), ...(unallocated > 0 ? [{ name: 'Non réparti', v: unallocated, kind: 'none' }] : [])];
  const total = parts.reduce((s, p) => s + p.v, 0);
  if (total <= 0) return null;
  const color = (k: string, i: number) => (k === 'salaires' ? 'bg-sky-500' : k === 'moyens' ? 'bg-emerald-500' : k === 'none' ? 'bg-slate-300 dark:bg-slate-600' : ['bg-violet-500', 'bg-amber-500', 'bg-pink-500'][i % 3]);
  return (
    <div>
      <div className="flex h-3 overflow-hidden rounded-full bg-surface-2" role="img" aria-label="Répartition du budget">
        {parts.map((p, i) => <div key={p.name} className={color(p.kind, i)} style={{ width: `${(p.v / total) * 100}%` }} title={`${p.name} : ${formatEuro(p.v)}`} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs">{parts.map((p, i) => (
        <span key={p.name} className="inline-flex items-center gap-1.5"><span className={`h-2 w-2 rounded-full ${color(p.kind, i)}`} />{p.name} <span className="text-muted">{Math.round((p.v / total) * 100)} %</span></span>))}
      </div>
    </div>
  );
}

export function StatusBadge({ tone, children }: { tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral'; children: React.ReactNode }) {
  return <Badge tone={tone}>{children}</Badge>;
}
