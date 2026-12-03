import { useEffect, useMemo, useState } from 'react';
import { FileImage, PiggyBank, Plus, Settings2, Trash2 } from 'lucide-react';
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

/** Ajouter / retirer des fonds sur le compte bancaire, ou transférer vers un autre compte. */
export function FundsModal({ mode, account, accounts, onClose, onDone }: {
  mode: 'add' | 'remove' | 'transfer'; account: OverviewAccount; accounts: OverviewAccount[]; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const others = accounts.filter((a) => a.id !== account.id);
  const [toAcc, setToAcc] = useState(others[0]?.id ?? '');
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [overdraft, setOverdraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = toInt(amount);
  const valid = Number.isInteger(n) && n > 0 && (mode === 'transfer' ? !!toAcc : label.trim().length >= 2);
  const title = mode === 'add' ? `Ajouter des fonds — ${account.name}` : mode === 'remove' ? `Retirer des fonds — ${account.name}` : `Transférer — ${account.name}`;
  return (
    <Modal open title={title} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          if (mode === 'transfer') unwrap(await supabase.rpc('budget_transfer', { p_from_account: account.id, p_from_envelope: null, p_to_account: toAcc, p_to_envelope: null,
            p_amount: n, p_label: label.trim() || null, p_allow_overdraft: overdraft }));
          else unwrap(await supabase.rpc('budget_adjust', { p_account: account.id, p_envelope: null, p_amount: mode === 'add' ? n : -n, p_label: label.trim(), p_allow_overdraft: overdraft }));
          toast('success', 'Mouvement enregistré'); await onDone(); onClose();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Valider</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Montant (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint={mode !== 'add' ? `Solde du compte : ${formatEuro(account.total)}` : undefined} />
        {mode === 'transfer' && (
          <SelectField label="Vers le compte" value={toAcc} onChange={(e) => setToAcc(e.target.value)}>
            {others.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </SelectField>)}
      </div>
      <TextField label={mode === 'transfer' ? 'Libellé (facultatif)' : 'Libellé'} required={mode !== 'transfer'} value={label} onChange={(e) => setLabel(e.target.value)}
        placeholder={mode === 'add' ? 'Dotation, recette exceptionnelle…' : mode === 'remove' ? 'Dépense, reprise de crédits…' : 'Fonds de décembre…'} maxLength={200} />
      <p className="text-xs text-muted">Seul le compte bancaire change : les enveloppes se gèrent depuis Budget → Enveloppes.</p>
      {mode !== 'add' && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overdraft} onChange={(e) => setOverdraft(e.target.checked)} /> Autoriser un solde négatif</label>}
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}

/** Allouer ou réduire une enveloppe (budget.manage). */
export function EnvelopeAdjustModal({ envelope, accountName, mode, onClose, onDone }: {
  envelope: Envelope; accountName: string; mode: 'add' | 'remove'; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const [amount, setAmount] = useState('');
  const [label, setLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = toInt(amount);
  const valid = Number.isInteger(n) && n > 0 && (mode === 'add' || n <= envelope.balance);
  return (
    <Modal open title={`${mode === 'add' ? 'Allouer' : 'Réduire'} — ${accountName} · ${envelope.name}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          unwrap(await supabase.rpc('budget_envelope_adjust', { p_envelope: envelope.id, p_amount: mode === 'add' ? n : -n, p_label: label.trim() || null }));
          toast('success', `${mode === 'add' ? 'Ajouté' : 'Retiré'} : ${formatEuro(n)} sur l’enveloppe ${envelope.name}`); onClose(); await onDone();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Valider</Button></>}>
      <TextField label="Montant (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)}
        hint={`Enveloppe actuelle : ${formatEuro(envelope.balance)}`} error={mode === 'remove' && Number.isInteger(n) && n > envelope.balance ? 'Une enveloppe ne descend pas sous 0' : null} />
      <TextField label="Libellé (facultatif)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200}
        placeholder={mode === 'add' ? 'Enveloppe de décembre…' : 'Ajustement, reprise…'} />
      <p className="text-xs text-muted">L’enveloppe est un plafond de dépenses : aucun argent ne bouge sur le compte bancaire.</p>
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

/** Enveloppes d'un compte : solde, consommé, demandes en attente. */
export type SavingsAction = 'add' | 'use' | 'cap';

export function EnvelopeCards({ envelopes, onAdjust, onSavings }: {
  envelopes: Envelope[]; onAdjust?: (e: Envelope, mode: 'add' | 'remove') => void; onSavings?: (e: Envelope, action: SavingsAction) => void;
}) {
  if (envelopes.length === 0) return <p className="text-sm text-muted">Aucune enveloppe.</p>;
  const tone = (k: string) => (k === 'salaires' ? 'border-l-sky-500' : k === 'moyens' ? 'border-l-emerald-500' : k === 'economies' ? 'border-l-amber-500' : 'border-l-violet-500');
  return (
    <div className="grid gap-3 sm:grid-cols-2">{envelopes.map((e) => e.kind === 'economies' ? <SavingsCard key={e.id} e={e} onSavings={onSavings} /> : (
      <div key={e.id} className={`rounded-lg border border-border border-l-4 ${tone(e.kind)} p-3 ${e.active === false ? 'opacity-60' : ''}`}>
        <p className="text-xs uppercase tracking-wide text-muted">Enveloppe {e.name}{e.active === false ? ' (désactivée)' : ''}</p>
        <p className="text-xl font-bold"><Amount value={e.balance} /></p>
        <dl className="mt-1 grid grid-cols-2 gap-x-2 text-xs">
          {e.consumed != null && <><dt className="text-muted">Consommé</dt><dd className="text-right"><Amount value={e.consumed} /></dd></>}
          {!!e.pending && <><dt className="text-muted">Demandes en attente</dt><dd className={`text-right ${e.pending > e.balance ? 'font-semibold text-warning' : ''}`}><Amount value={e.pending} /></dd></>}
        </dl>
        {onAdjust && e.active !== false && <div className="mt-2 flex gap-2">
          <Button size="sm" onClick={() => onAdjust(e, 'add')}><Plus /> Allouer</Button>
          <Button size="sm" variant="secondary" disabled={e.balance <= 0} onClick={() => onAdjust(e, 'remove')}>Réduire</Button></div>}
      </div>))}
    </div>
  );
}

/** Case « Économies » : la cagnotte du service, avec la jauge du plafond mensuel. */
function SavingsCard({ e, onSavings }: { e: Envelope; onSavings?: (e: Envelope, action: SavingsAction) => void }) {
  const saved = e.savedThisMonth ?? 0;
  const cap = e.monthlyCap ?? null;
  const left = cap == null ? null : Math.max(cap - saved, 0);
  const pct = cap ? Math.min(100, Math.round((saved / cap) * 100)) : 0;
  const month = new Date().toLocaleDateString('fr-FR', { month: 'long' });
  return (
    <div className="rounded-lg border border-amber-300 border-l-4 border-l-amber-500 bg-amber-50/60 p-3 dark:border-amber-700 dark:bg-amber-950/20 sm:col-span-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="flex items-center gap-1.5 text-xs uppercase tracking-wide text-muted"><PiggyBank className="h-4 w-4" /> Économies du service</p>
          <p className="text-2xl font-bold"><Amount value={e.balance} /></p>
          <p className="text-xs text-muted">Argent mis de côté, disponible quand le service en a besoin.</p>
        </div>
        {onSavings && <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => onSavings(e, 'add')} disabled={left === 0}><Plus /> Ajouter aux économies</Button>
          <Button size="sm" variant="secondary" disabled={e.balance <= 0} onClick={() => onSavings(e, 'use')}>Utiliser</Button>
          <Button size="sm" variant="ghost" onClick={() => onSavings(e, 'cap')}><Settings2 /> Plafond</Button>
        </div>}
      </div>
      <div className="mt-3">
        {cap == null ? (
          <p className="text-xs text-muted">En {month} : <strong><Amount value={saved} /></strong> mis de côté · aucun plafond mensuel.</p>
        ) : (<>
          <div className="flex justify-between text-xs">
            <span>En {month} : <strong><Amount value={saved} /></strong> sur <Amount value={cap} /> autorisés</span>
            <span className={left === 0 ? 'font-semibold text-warning' : 'text-muted'}>{left === 0 ? 'Plafond atteint' : <>Reste <Amount value={left ?? 0} /></>}</span>
          </div>
          <div className="mt-1 h-2 overflow-hidden rounded-full bg-surface-2" role="progressbar" aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100} aria-label="Plafond mensuel d’économies">
            <div className={`h-full rounded-full ${left === 0 ? 'bg-warning' : 'bg-amber-500'}`} style={{ width: `${pct}%` }} />
          </div>
          <p className="mt-1 text-xs text-muted">Le compteur repart à zéro le 1er de chaque mois.</p>
        </>)}
      </div>
    </div>
  );
}

/** Ajouter aux économies, les utiliser, ou régler le plafond mensuel. */
export function SavingsModal({ envelope, envelopes, accountId, accountName, action, onClose, onDone }: {
  envelope: Envelope; envelopes: Envelope[]; accountId: string; accountName: string; action: SavingsAction; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const others = envelopes.filter((x) => x.kind !== 'economies' && x.active !== false);
  const [amount, setAmount] = useState(action === 'cap' && envelope.monthlyCap != null ? String(envelope.monthlyCap) : '');
  const [source, setSource] = useState(action === 'use' ? (others.find((x) => x.kind === 'moyens')?.id ?? others[0]?.id ?? '') : '');
  const [label, setLabel] = useState('');
  const [noLimit, setNoLimit] = useState(envelope.monthlyCap == null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const n = toInt(amount);
  const saved = envelope.savedThisMonth ?? 0;
  const left = envelope.monthlyCap == null ? null : Math.max(envelope.monthlyCap - saved, 0);
  const src = others.find((x) => x.id === source);
  let problem: string | null = null;
  if (action === 'add' && Number.isInteger(n)) {
    if (left != null && n > left) problem = `Plafond du mois : il reste ${formatEuro(left)} à économiser.`;
    else if (src && n > src.balance) problem = `L’enveloppe ${src.name} n’a que ${formatEuro(src.balance)}.`;
  }
  if (action === 'use' && Number.isInteger(n) && n > envelope.balance) problem = `Les économies ne contiennent que ${formatEuro(envelope.balance)}.`;
  const valid = action === 'cap' ? (noLimit || (Number.isInteger(n) && n >= 0)) : Number.isInteger(n) && n > 0 && !problem && (action === 'add' || !!source);
  const title = action === 'add' ? 'Ajouter aux économies' : action === 'use' ? 'Utiliser les économies' : 'Plafond mensuel d’économies';
  return (
    <Modal open title={`${title} — ${accountName}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} onClick={async () => {
        setBusy(true); setErr(null);
        try {
          if (action === 'add') {
            unwrap(await supabase.rpc('budget_savings_add', { p_account: accountId, p_amount: n, p_source: source || null, p_label: label.trim() || null }));
            toast('success', `${formatEuro(n)} ajoutés aux économies de ${accountName}`);
          } else if (action === 'use') {
            unwrap(await supabase.rpc('budget_savings_use', { p_account: accountId, p_amount: n, p_target: source, p_label: label.trim() || null }));
            toast('success', `${formatEuro(n)} d’économies versés sur l’enveloppe ${src?.name ?? ''}`);
          } else {
            unwrap(await supabase.rpc('budget_savings_cap_set', { p_account: accountId, p_cap: noLimit ? null : n }));
            toast('success', noLimit ? 'Économies sans plafond mensuel' : `Plafond : ${formatEuro(n)} par mois`);
          }
          onClose(); await onDone();
        } catch (e) { setErr(errorMessage(e)); setBusy(false); }
      }}>Valider</Button></>}>
      {action === 'add' && <>
        <div className="rounded-lg bg-surface-2 p-3 text-sm">
          Économies actuelles : <strong>{formatEuro(envelope.balance)}</strong><br />
          {left == null ? 'Aucun plafond mensuel.' : <>Ce mois-ci : {formatEuro(saved)} mis de côté, <strong>il reste {formatEuro(left)}</strong> sur {formatEuro(envelope.monthlyCap ?? 0)} autorisés.</>}
        </div>
        <TextField label="Montant à mettre de côté (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={problem} />
        <SelectField label="D’où vient l’argent ?" value={source} onChange={(e) => setSource(e.target.value)}
          hint={source ? 'Le montant est retiré de cette enveloppe (budget non dépensé) puis mis de côté.' : 'Budget supplémentaire accordé par les finances, versé directement dans les économies.'}>
          <option value="">Nouveau budget (donné par les finances)</option>
          {others.map((x) => <option key={x.id} value={x.id}>Budget non dépensé — enveloppe {x.name} ({formatEuro(x.balance)} disponibles)</option>)}
        </SelectField>
        <TextField label="Libellé (facultatif)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} placeholder="Reste du mois de novembre…" />
      </>}
      {action === 'use' && <>
        <div className="rounded-lg bg-surface-2 p-3 text-sm">Économies disponibles : <strong>{formatEuro(envelope.balance)}</strong></div>
        <TextField label="Montant à utiliser (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} error={problem} />
        <SelectField label="Verser sur l’enveloppe" value={source} onChange={(e) => setSource(e.target.value)} hint="Le service pourra dépenser ce montant via ses demandes de moyens.">
          {others.map((x) => <option key={x.id} value={x.id}>{x.name} (actuellement {formatEuro(x.balance)})</option>)}
        </SelectField>
        <TextField label="Libellé (facultatif)" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} placeholder="Achat de véhicules…" />
      </>}
      {action === 'cap' && <>
        <p className="text-sm">Combien le service peut-il mettre de côté <strong>chaque mois</strong> ? Le compteur repart à zéro le 1er du mois ; les économies déjà faites restent acquises.</p>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={noLimit} onChange={(e) => setNoLimit(e.target.checked)} /> Pas de plafond</label>
        {!noLimit && <TextField label="Plafond mensuel (€)" required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)}
          hint={`Déjà mis de côté ce mois-ci : ${formatEuro(saved)}`} />}
      </>}
      {err && <Alert tone="danger">{err}</Alert>}
    </Modal>
  );
}

export function StatusBadge({ tone, children }: { tone: 'info' | 'warning' | 'success' | 'danger' | 'neutral'; children: React.ReactNode }) {
  return <Badge tone={tone}>{children}</Badge>;
}
