import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertTriangle, ArrowDownLeft, AtSign, ArrowUpRight, BookOpen, CalendarClock, FileSignature, Inbox, KeyRound, Landmark, Plus, RefreshCw, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card, StatCard } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { DataTable } from '@/components/ui/DataTable';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime, formatEuro } from '@/lib/format';
import { OPEN_STATUSES, REQUEST_STATUS, URGENCY, type BudgetSettings, type BudgetContract, type BudgetRequest, type Forecast, type OverviewAccount, type RequestStatus } from './api';
import { Amount, EnvelopeCards, FundsModal, UrgencyBadge } from './components';
import { EnvelopesTab } from './EnvelopesTab';

const TABS = ['comptes', 'enveloppes', 'demandes', 'previsions', 'contrats', 'acces'] as const;
type Tab = (typeof TABS)[number];
const TAB_LABEL: Record<Tab, string> = { comptes: 'Comptes', enveloppes: 'Enveloppes', demandes: 'Demandes', previsions: 'Prévisions', contrats: 'Contrats', acces: 'Accès des services' };
const URG_ORDER = { urgente: 0, prioritaire: 1, normale: 2 } as const;

/** Espace budget des finances : comptes, demandes, prévisions, contrats. */
export function BudgetPage() {
  const [params, setParams] = useSearchParams();
  const tab = (TABS as readonly string[]).includes(params.get('onglet') ?? '') ? params.get('onglet') as Tab : 'comptes';
  const q = useQuery(async () => {
    const [o, r] = await Promise.all([supabase.rpc('budget_overview'), supabase.from('budget_requests').select('*').order('created_at', { ascending: false }).limit(500)]);
    return { accounts: unwrap(o) as OverviewAccount[], requests: unwrap(r) as BudgetRequest[] };
  }, []);
  useEffect(() => {
    const ch = supabase.channel(`budget-${crypto.randomUUID()}`).on('postgres_changes', { event: '*', schema: 'public', table: 'budget_requests' }, () => void q.reload()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  const pending = (q.data?.requests ?? []).filter((r) => OPEN_STATUSES.includes(r.status));
  return (
    <>
      <PageHeader eyebrow="Finances publiques" title="Budget des services publics" subtitle="Comptes de la Préfecture et des services, enveloppes, demandes de moyens, prévisions et contrats."
        actions={<Link to="/budget/manuel" className="inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 text-sm font-medium hover:bg-surface-2"><BookOpen className="h-4 w-4" /> Manuel des services</Link>} />
      <div role="tablist" aria-label="Rubriques" className="mb-4 flex flex-wrap gap-1 border-b border-border">
        {TABS.map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} onClick={() => setParams({ onglet: t })}
            className={`-mb-px flex items-center gap-1.5 border-b-2 px-3 py-2 text-sm ${tab === t ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted hover:text-ink'}`}>
            {TAB_LABEL[t]}
            {t === 'demandes' && pending.length > 0 && <span className={`rounded-full px-1.5 text-[11px] font-bold text-white ${pending.some((r) => r.urgency === 'urgente') ? 'bg-red-600' : 'bg-primary'}`}>{pending.length}</span>}
          </button>))}
      </div>
      <AsyncView state={q}>{(d) => (
        tab === 'comptes' ? <AccountsTab accounts={d.accounts} reload={q.reload} />
        : tab === 'enveloppes' ? <EnvelopesTab />
        : tab === 'demandes' ? <RequestsTab requests={d.requests} accounts={d.accounts} />
        : tab === 'previsions' ? <ForecastsTab accounts={d.accounts} reloadAccounts={q.reload} />
        : tab === 'contrats' ? <ContractsTab accounts={d.accounts} />
        : <AccessTab accounts={d.accounts} />
      )}</AsyncView>
    </>
  );
}

function AccountsTab({ accounts, reload }: { accounts: OverviewAccount[]; reload: () => Promise<void> }) {
  const { can } = useAuth();
  const navigate = useNavigate();
  const manage = can({ all: ['budget.manage'] });
  const [funds, setFunds] = useState<{ mode: 'add' | 'remove' | 'transfer'; account: OverviewAccount } | null>(null);
  const [create, setCreate] = useState(false);
  const pref = accounts.find((a) => a.kind === 'prefecture');
  const services = accounts.filter((a) => a.kind === 'service');
  const env = (a: OverviewAccount, kind: string) => a.envelopes.filter((e) => e.kind === kind).reduce((s, e) => s + e.balance, 0);
  const totalServices = services.reduce((s, a) => s + env(a, 'salaires') + env(a, 'moyens'), 0);
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard label="Compte Préfecture" icon={<Landmark />} value={pref ? formatEuro(pref.total) : '—'} hint="Compte bancaire" />
        <StatCard label="Enveloppes des services" icon={<Wallet />} value={formatEuro(totalServices)} hint={`${services.length} service(s), sans compte bancaire`} />
        <StatCard label="Demandes à traiter" icon={<Inbox />} value={String(accounts.reduce((s, a) => s + a.pendingRequests, 0))}
          hint={accounts.some((a) => a.urgentRequests > 0) ? `${accounts.reduce((s, a) => s + a.urgentRequests, 0)} urgente(s)` : 'Aucune urgente'} />
      </div>
      {pref && (
        <Card title="Compte Préfecture" icon={<Landmark />} actions={<div className="flex flex-wrap gap-2">
          {manage && <><Button size="sm" onClick={() => setFunds({ mode: 'add', account: pref })}><ArrowDownLeft /> Ajouter</Button>
            <Button size="sm" variant="secondary" onClick={() => setFunds({ mode: 'remove', account: pref })}><ArrowUpRight /> Retirer</Button></>}
          <Button size="sm" variant="ghost" onClick={() => navigate(`/budget/compte/${pref.id}`)}>Détail</Button></div>}>
          <AccountBody a={pref} />
        </Card>)}
      <Card title="Services publics" description="Les services n’ont pas de compte bancaire : ils disposent d’enveloppes, et les demandes accordées sont payées par la Préfecture." actions={manage && <Button size="sm" onClick={() => setCreate(true)}><Plus /> Nouveau service</Button>}>
        {services.length === 0 ? <EmptyState title="Aucun service">Créez un compte par service public, ou importez la sauvegarde.</EmptyState> : (
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{services.map((a) => (
            <button key={a.id} type="button" onClick={() => navigate(`/budget/compte/${a.id}`)}
              className={`rounded-xl border bg-surface p-4 text-left shadow-card transition hover:border-primary ${a.active ? 'border-border' : 'border-dashed border-border opacity-60'}`}>
              <div className="flex items-start justify-between gap-2">
                <span className="font-semibold">{a.name}</span>
                {a.pendingRequests > 0 && <span className={`rounded-full px-2 py-0.5 text-xs font-bold text-white ${a.urgentRequests ? 'bg-red-600' : 'bg-primary'}`}>{a.pendingRequests} demande{a.pendingRequests > 1 ? 's' : ''}</span>}
              </div>
              <p className="mt-2 text-2xl font-bold"><Amount value={env(a, 'salaires') + env(a, 'moyens')} /></p>
              <p className="text-xs text-muted">Enveloppes disponibles</p>
              <dl className="mt-2 grid grid-cols-2 gap-1 border-t border-border pt-2 text-xs">
                <dt className="text-muted">Enveloppe Salaires</dt><dd className="text-right"><Amount value={env(a, 'salaires')} /></dd>
                <dt className="text-muted">Enveloppe Moyens</dt><dd className="text-right"><Amount value={env(a, 'moyens')} /></dd>
                <dt className="text-muted">Économies</dt><dd className="text-right"><Amount value={env(a, 'economies')} /></dd>
              </dl>
            </button>))}
          </div>)}
      </Card>
      {funds && <FundsModal mode={funds.mode} account={funds.account} accounts={accounts} onClose={() => setFunds(null)} onDone={reload} />}
      {create && <AccountForm onClose={() => setCreate(false)} onDone={async () => { setCreate(false); await reload(); }} />}
    </div>
  );
}

export function AccountBody({ a }: { a: { total: number; envelopes: OverviewAccount['envelopes'] } }) {
  return (
    <div className="grid gap-4 md:grid-cols-[minmax(180px,1fr)_2fr]">
      <div className="rounded-lg bg-surface-2 p-3">
        <p className="text-xs uppercase tracking-wide text-muted">Compte bancaire</p>
        <p className="text-3xl font-bold"><Amount value={a.total} /></p>
        <p className="mt-1 text-xs text-muted">Argent réellement disponible sur le compte.</p>
      </div>
      <div>
        <p className="mb-2 text-xs text-muted">Enveloppes : plafonds alloués par les finances, prélevés à chaque demande accordée.</p>
        <EnvelopeCards envelopes={a.envelopes} />
      </div>
    </div>
  );
}

export function AccountForm({ initial, extra, onClose, onDone }: { initial?: { id: string; name: string; discordRoleId: string | null; active: boolean }; extra?: React.ReactNode; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ name: initial?.name ?? '', role: initial?.discordRoleId ?? '', active: initial?.active ?? true });
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title={initial ? `Réglages — ${initial.name}` : 'Nouveau service public'} onClose={() => !busy && onClose()} footer={<>
      {extra}
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={v.name.trim().length < 2 || (!!v.role && !/^[0-9]{5,25}$/.test(v.role))} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('budget_account_save', { p_id: initial?.id ?? null, p_name: v.name.trim(), p_role_id: v.role || null, p_active: v.active, p_sort: null })); toast('success', 'Compte enregistré'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <TextField label="Nom du service" required value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} placeholder="Police nationale" />
      <TextField label="Rôle Discord à mentionner (facultatif)" inputMode="numeric" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value.trim() })}
        hint="Clic droit sur le rôle dans Discord → Copier l’identifiant. Mentionné dans les notifications destinées au service." />
      {initial && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => setV({ ...v, active: e.target.checked })} /> Compte actif</label>}
      {!initial && <p className="text-xs text-muted">Les enveloppes « Salaires » et « Moyens » sont créées automatiquement ; vous pourrez en ajouter d’autres.</p>}
    </Modal>
  );
}

function RequestsTab({ requests, accounts }: { requests: BudgetRequest[]; accounts: OverviewAccount[] }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState<'open' | RequestStatus | ''>('open');
  const [account, setAccount] = useState('');
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';
  const rows = requests.filter((r) => (status === 'open' ? OPEN_STATUSES.includes(r.status) : !status || r.status === status) && (!account || r.account_id === account))
    .sort((a, b) => (status === 'open' ? URG_ORDER[a.urgency] - URG_ORDER[b.urgency] || a.created_at.localeCompare(b.created_at) : b.created_at.localeCompare(a.created_at)));
  return (
    <div className="space-y-4">
    <DoubleValidationCard />
    <FinanceRoleCard />
    <Card>
      <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-muted">
        {(['urgente', 'prioritaire', 'normale'] as const).map((u) => <span key={u} className="inline-flex items-center gap-1.5"><span className={`h-2.5 w-2.5 rounded-full ${URGENCY[u].dot}`} />{URGENCY[u].label}</span>)}
      </div>
      <DataTable rows={rows} rowKey={(r) => r.id} onRowClick={(r) => navigate(`/budget/demande/${r.id}`)} empty="Aucune demande"
        rowClassName={(r) => (OPEN_STATUSES.includes(r.status) ? URGENCY[r.urgency].row : '')}
        toolbar={<div className="flex flex-wrap gap-2">
          <select aria-label="Statut" className="field-input w-auto" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
            <option value="open">À traiter</option><option value="">Toutes</option>
            {Object.entries(REQUEST_STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
          </select>
          <select aria-label="Service" className="field-input w-auto" value={account} onChange={(e) => setAccount(e.target.value)}>
            <option value="">Tous les services</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select></div>}
        columns={[
          { key: 'u', header: 'Priorité', value: (r) => URG_ORDER[r.urgency], render: (r) => <UrgencyBadge u={r.urgency} /> },
          { key: 'ref', header: 'N°', value: (r) => r.ref, render: (r) => <span className="font-mono text-xs">{r.ref}</span> },
          { key: 's', header: 'Service', value: (r) => name(r.account_id), render: (r) => <span className="font-medium">{name(r.account_id)}</span> },
          { key: 'o', header: 'Objet', value: (r) => r.object, render: (r) => <>{r.object}<span className="block text-xs text-muted">{r.requester_name}</span></> },
          { key: 'm', header: 'Montant', value: (r) => r.amount, render: (r) => <Amount value={r.amount} />, className: 'text-right' },
          { key: 'st', header: 'Statut', value: (r) => r.status, render: (r) => <Badge tone={REQUEST_STATUS[r.status].tone}>{REQUEST_STATUS[r.status].label}</Badge> },
          { key: 'd', header: 'Reçue', value: (r) => r.created_at, render: (r) => <span className="whitespace-nowrap text-xs">{formatDateTime(r.created_at)}</span> },
        ]} />
    </Card>
    </div>
  );
}

/** Réglage de la double validation (budget.manage). */
function DoubleValidationCard() {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can({ all: ['budget.manage'] });
  const q = useQuery(async () => unwrap(await supabase.rpc('budget_settings')) as BudgetSettings, []);
  const [edit, setEdit] = useState(false);
  const [v, setV] = useState({ actif: true, seuil: '', reason: '' });
  const dv = q.data?.doubleValidation;
  if (!dv) return null;
  const n = Number(v.seuil.replace(/[\s\u202f\u00a0]/g, ''));
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-3 text-sm">
      <KeyRound className="h-4 w-4 text-primary" />
      <span className="flex-1">{dv.actif
        ? <>Double validation <strong>active</strong> : une décision de plus de <strong>{formatEuro(dv.seuil)}</strong> doit être validée par une seconde personne avant tout prélèvement, sauf pour les personnes ayant le droit « Décider sans seconde validation » (Administration → droits).</>
        : <>Double validation <strong>désactivée</strong> : chaque décision est appliquée immédiatement.</>}</span>
      {manage && <Button size="sm" variant="secondary" onClick={() => { setV({ actif: dv.actif, seuil: String(dv.seuil), reason: '' }); setEdit(true); }}>Modifier</Button>}
      {edit && <Modal open title="Double validation des demandes" onClose={() => setEdit(false)} footer={<>
        <Button variant="secondary" onClick={() => setEdit(false)}>Annuler</Button>
        <Button disabled={!Number.isInteger(n) || n < 0 || v.reason.trim().length < 2} onClick={async () => {
          try { unwrap(await supabase.rpc('budget_double_validation_save', { p_active: v.actif, p_threshold: n, p_reason: v.reason.trim() })); toast('success', 'Réglage enregistré'); setEdit(false); await q.reload(); }
          catch (e) { toast('danger', errorMessage(e)); }
        }}>Enregistrer</Button></>}>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.actif} onChange={(e) => setV({ ...v, actif: e.target.checked })} /> Activer la double validation</label>
        <TextField label="Seuil (€)" inputMode="numeric" value={v.seuil} onChange={(e) => setV({ ...v, seuil: e.target.value })} hint="Au-delà de ce montant accordé, une autre personne ayant le droit de décider doit valider." />
        <TextField label="Motif de la modification" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
      </Modal>}
    </div>
  );
}

/** Rôle Discord des Finances publiques, mentionné sur les nouvelles demandes de moyens. */
function FinanceRoleCard() {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can({ any: ['budget.manage', 'discord.manage'] });
  const q = useQuery(async () => unwrap(await supabase.rpc('budget_settings')) as BudgetSettings, []);
  const [edit, setEdit] = useState(false);
  const [role, setRole] = useState('');
  if (!q.data) return null;
  const current = q.data.financeRole ?? null;
  const ok = role.trim() === '' || /^[0-9]{5,25}$/.test(role.trim());
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface p-3 text-sm">
      <AtSign className="h-4 w-4 text-primary" />
      <span className="flex-1">{current
        ? <>Rôle Discord des Finances publiques : <span className="font-mono">{current}</span>. Il est mentionné, avec le rôle du service, à chaque nouvelle demande de moyens, et sur les réponses des services et les prévisions à valider.</>
        : <>Aucun rôle Discord des Finances publiques : les nouvelles demandes ne mentionnent que le rôle du service.</>}</span>
      {manage && <Button size="sm" variant="secondary" onClick={() => { setRole(current ?? ''); setEdit(true); }}>{current ? 'Modifier' : 'Définir'}</Button>}
      {edit && <Modal open title="Rôle Discord des Finances publiques" onClose={() => setEdit(false)} footer={<>
        <Button variant="secondary" onClick={() => setEdit(false)}>Annuler</Button>
        <Button disabled={!ok} onClick={async () => {
          try { unwrap(await supabase.rpc('budget_finance_role_save', { p_role: role.trim() || null })); toast('success', role.trim() ? 'Rôle enregistré' : 'Rôle retiré'); setEdit(false); await q.reload(); }
          catch (e) { toast('danger', errorMessage(e)); }
        }}>Enregistrer</Button></>}>
        <TextField label="Identifiant du rôle" inputMode="numeric" value={role} onChange={(e) => setRole(e.target.value.trim())} placeholder="Ex. 1205629589515276359"
          error={ok ? null : 'Identifiant numérique attendu'}
          hint="Dans Discord : Paramètres du serveur → Rôles → clic droit (appui long) sur le rôle → Copier l’identifiant. Laissez vide pour ne mentionner personne." />
      </Modal>}
    </div>
  );
}

function ForecastsTab({ accounts, reloadAccounts }: { accounts: OverviewAccount[]; reloadAccounts: () => Promise<void> }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can({ all: ['budget.manage'] });
  const [show, setShow] = useState<'prevue' | 'all'>('prevue');
  const [validate, setValidate] = useState<Forecast | null>(null);
  const [ignore, setIgnore] = useState<Forecast | null>(null);
  const [add, setAdd] = useState(false);
  const q = useQuery(async () => {
    await supabase.rpc('budget_forecasts_refresh');
    return unwrap(await supabase.from('budget_forecasts').select('*').order('due_on').limit(500)) as Forecast[];
  }, []);
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';
  const pref = accounts.find((a) => a.kind === 'prefecture');
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
  return (
    <AsyncView state={q}>{(list) => {
      const pending = list.filter((f) => f.status === 'prevue');
      const prefPending = pending.filter((f) => f.account_id === pref?.id);
      const in4w = new Date(Date.now() + 28 * 86400000).toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });
      const projected = (pref?.total ?? 0) + prefPending.filter((f) => f.due_on <= in4w).reduce((s, f) => s + f.amount, 0);
      const rows = (show === 'prevue' ? pending : list);
      let running = pref?.total ?? 0;
      const runningById: Record<string, number> = {};
      for (const f of prefPending) { running += f.amount; runningById[f.id] = running; }
      return (
        <div className="space-y-6">
          <Alert tone="info" title="Rien n’est appliqué automatiquement">Les prévisions (impôts des entreprises à encaisser, échéances des contrats, prévisions saisies) ne modifient aucun solde tant qu’un agent des finances ne les a pas validées.</Alert>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Compte Préfecture aujourd’hui" icon={<Landmark />} value={formatEuro(pref?.total ?? 0)} />
            <StatCard label="Solde prévu dans 4 semaines" icon={<CalendarClock />} value={formatEuro(projected)} hint="Si toutes les prévisions sont validées" />
            <StatCard label="Prévisions à valider" icon={<AlertTriangle />} value={String(pending.filter((f) => f.due_on <= today).length)} hint={`${pending.length} prévue(s) au total`} />
          </div>
          <Card actions={<div className="flex flex-wrap gap-2">
            <select aria-label="Afficher" className="field-input h-8 w-auto py-0 text-xs" value={show} onChange={(e) => setShow(e.target.value as 'prevue' | 'all')}>
              <option value="prevue">À valider</option><option value="all">Toutes (historique)</option></select>
            <Button size="sm" variant="secondary" onClick={() => void q.reload()}><RefreshCw /> Actualiser</Button>
            {manage && <Button size="sm" onClick={() => setAdd(true)}><Plus /> Prévision</Button>}</div>}>
            <DataTable rows={rows} rowKey={(f) => f.id} empty="Aucune prévision" columns={[
              { key: 'd', header: 'Échéance', value: (f) => f.due_on, render: (f) => <span className={`whitespace-nowrap ${f.status === 'prevue' && f.due_on <= today ? 'font-semibold text-warning' : ''}`}>{formatDate(f.due_on)}</span> },
              { key: 'l', header: 'Libellé', value: (f) => f.label, render: (f) => <>{f.label}<span className="block text-xs text-muted">{name(f.account_id)} · {f.kind === 'impots' ? 'Impôts' : f.kind === 'contrat' ? 'Contrat' : 'Saisie'}</span></> },
              { key: 'm', header: 'Montant', value: (f) => f.amount, render: (f) => <Amount value={f.amount} className={f.amount > 0 ? 'text-success' : ''} />, className: 'text-right' },
              { key: 'p', header: 'Solde prévu (Préfecture)', value: (f) => runningById[f.id] ?? 0, render: (f) => runningById[f.id] != null ? <Amount value={runningById[f.id]!} /> : '', className: 'text-right' },
              { key: 's', header: 'État', value: (f) => f.status, render: (f) => f.status === 'prevue' ? (manage ? <span className="flex gap-1">
                  <Button size="sm" onClick={() => setValidate(f)}>Valider</Button><Button size="sm" variant="ghost" onClick={() => setIgnore(f)}>Ignorer</Button></span> : <Badge tone="info">Prévue</Badge>)
                : <span className="text-xs"><Badge tone={f.status === 'validee' ? 'success' : 'neutral'}>{f.status === 'validee' ? 'Validée' : f.status === 'ignoree' ? 'Ignorée' : 'Caduque'}</Badge>
                  {f.decided_by_name && <span className="block text-muted">{f.decided_by_name}</span>}{f.note && <span className="block text-muted">{f.note}</span>}</span> },
            ]} />
          </Card>
          {validate && <ValidateForecast f={validate} onClose={() => setValidate(null)} onDone={async () => { setValidate(null); await q.reload(); await reloadAccounts(); }} />}
          {ignore && <ConfirmDialog open title="Ignorer la prévision" reason="required" confirmLabel="Ignorer" message={<>{ignore.label} — {formatEuro(ignore.amount)}. Aucun mouvement ne sera enregistré.</>}
            onClose={() => setIgnore(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('budget_forecast_ignore', { p_forecast: ignore.id, p_reason: r })); toast('success', 'Prévision ignorée'); await q.reload(); }} />}
          {add && <ForecastForm accounts={accounts} onClose={() => setAdd(false)} onDone={async () => { setAdd(false); await q.reload(); }} />}
        </div>
      );
    }}</AsyncView>
  );
}

function ValidateForecast({ f, onClose, onDone }: { f: Forecast; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [amount, setAmount] = useState(String(Math.abs(f.amount)));
  const [note, setNote] = useState('');
  const [overdraft, setOverdraft] = useState(false);
  const [busy, setBusy] = useState(false);
  const n = Number(amount.replace(/\s/g, ''));
  return (
    <Modal open title="Valider la prévision" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!Number.isInteger(n) || n <= 0} onClick={async () => {
        setBusy(true);
        try { unwrap(await supabase.rpc('budget_forecast_validate', { p_forecast: f.id, p_amount: f.amount < 0 ? -n : n, p_note: note || null, p_allow_overdraft: overdraft })); toast('success', 'Prévision validée : mouvement enregistré'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Valider et {f.amount > 0 ? 'encaisser' : 'débiter'}</Button></>}>
      <p className="text-sm"><strong>{f.label}</strong> — échéance {formatDate(f.due_on)}</p>
      <TextField label={f.amount > 0 ? 'Montant encaissé (€)' : 'Montant débité (€)'} inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)} hint="Modifiable si le montant réel diffère." />
      <TextField label="Note (facultatif)" value={note} onChange={(e) => setNote(e.target.value)} />
      {f.amount < 0 && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={overdraft} onChange={(e) => setOverdraft(e.target.checked)} /> Autoriser un solde négatif</label>}
    </Modal>
  );
}

function ForecastForm({ accounts, onClose, onDone }: { accounts: OverviewAccount[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ account: accounts.find((a) => a.kind === 'prefecture')?.id ?? '', label: '', amount: '', sens: 'recette', due: new Date().toLocaleDateString('sv-SE') });
  const n = Number(v.amount.replace(/\s/g, ''));
  return (
    <Modal open title="Nouvelle prévision" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!v.account || v.label.trim().length < 2 || !Number.isInteger(n) || n <= 0} onClick={async () => {
        try { unwrap(await supabase.rpc('budget_forecast_add', { p_account: v.account, p_envelope: null, p_label: v.label.trim(), p_amount: v.sens === 'recette' ? n : -n, p_due: v.due })); toast('success', 'Prévision ajoutée'); await onDone(); }
        catch (e) { toast('danger', errorMessage(e)); }
      }}>Ajouter</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Compte" value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })}>{accounts.filter((a) => a.kind === 'prefecture').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</SelectField>
        <SelectField label="Sens" value={v.sens} onChange={(e) => setV({ ...v, sens: e.target.value })}><option value="recette">Recette (entrée)</option><option value="depense">Dépense (sortie)</option></SelectField>
        <TextField label="Montant (€)" inputMode="numeric" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
        <TextField label="Échéance" type="date" value={v.due} onChange={(e) => setV({ ...v, due: e.target.value })} />
      </div>
      <TextField label="Libellé" value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} />
    </Modal>
  );
}

function ContractsTab({ accounts }: { accounts: OverviewAccount[] }) {
  const { can } = useAuth();
  const toast = useToast();
  const manage = can({ all: ['budget.manage'] });
  const [create, setCreate] = useState(false);
  const [end, setEnd] = useState<BudgetContract | null>(null);
  const q = useQuery(async () => unwrap(await supabase.from('budget_contracts').select('*').order('created_at', { ascending: false })) as BudgetContract[], []);
  const name = (id: string) => accounts.find((a) => a.id === id)?.name ?? '—';
  return (
    <Card title="Contrats avec des entreprises" icon={<FileSignature />} description="Dépense récurrente (chaque semaine ou chaque mois) : chaque échéance apparaît dans les prévisions et n’est débitée qu’après validation."
      actions={manage && <Button size="sm" onClick={() => setCreate(true)}><Plus /> Nouveau contrat</Button>}>
      <AsyncView state={q}>{(list) => (
        <DataTable rows={list} rowKey={(c) => c.id} empty="Aucun contrat" columns={[
          { key: 'r', header: 'N°', value: (c) => c.ref, render: (c) => <span className="font-mono text-xs">{c.ref}</span> },
          { key: 'c', header: 'Cocontractant', value: (c) => c.counterparty, render: (c) => <><span className="font-medium">{c.counterparty}</span><span className="block text-xs text-muted">{c.label}</span></> },
          { key: 'm', header: 'Montant', value: (c) => c.amount, render: (c) => <><Amount value={c.amount} /><span className="block text-xs text-muted">{c.frequency === 'hebdomadaire' ? 'par semaine' : 'par mois'}</span></>, className: 'text-right' },
          { key: 'a', header: 'Compte débité', value: (c) => name(c.account_id), render: (c) => name(c.account_id) },
          { key: 'p', header: 'Période', value: (c) => c.starts_on, render: (c) => <span className="text-xs">Du {formatDate(c.starts_on)}{c.ends_on ? ` au ${formatDate(c.ends_on)}` : ' (sans fin)'}</span> },
          { key: 's', header: 'Statut', value: (c) => c.status, render: (c) => c.status === 'actif' ? (manage ? <Button size="sm" variant="ghost" onClick={() => setEnd(c)}>Terminer</Button> : <Badge tone="success">Actif</Badge>)
            : <span className="text-xs"><Badge>Terminé</Badge>{c.ended_reason && <span className="block text-muted">{c.ended_reason}</span>}</span> },
        ]} />)}</AsyncView>
      {create && <ContractForm accounts={accounts} onClose={() => setCreate(false)} onDone={async () => { setCreate(false); await q.reload(); }} />}
      {end && <ConfirmDialog open title="Terminer le contrat" tone="danger" reason="required" confirmLabel="Terminer" message={<>{end.counterparty} — {end.label}. Les échéances futures non validées sont annulées.</>}
        onClose={() => setEnd(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('budget_contract_end', { p_contract: end.id, p_reason: r, p_end: null })); toast('success', 'Contrat terminé'); await q.reload(); }} />}
    </Card>
  );
}

function ContractForm({ accounts, onClose, onDone }: { accounts: OverviewAccount[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const companies = useQuery(async () => unwrap(await supabase.from('companies').select('id, name').eq('active', true).order('name')) as { id: string; name: string }[], []);
  const pref = accounts.find((a) => a.kind === 'prefecture');
  const [v, setV] = useState({ account: pref?.id ?? '', company: '', counterparty: '', label: '', amount: '',
    frequency: 'hebdomadaire', starts: new Date().toLocaleDateString('sv-SE'), ends: '' });
  const n = Number(v.amount.replace(/\s/g, ''));
  const ok = v.account && v.label.trim().length >= 2 && (v.company || v.counterparty.trim().length >= 2) && Number.isInteger(n) && n > 0 && v.starts && (!v.ends || v.ends >= v.starts);
  return (
    <Modal open size="lg" title="Nouveau contrat" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button disabled={!ok} onClick={async () => {
        try {
          unwrap(await supabase.rpc('budget_contract_save', { p_account: v.account, p_envelope: null, p_company: v.company || null, p_counterparty: v.counterparty || null,
            p_label: v.label.trim(), p_amount: n, p_frequency: v.frequency, p_starts: v.starts, p_ends: v.ends || null }));
          toast('success', 'Contrat enregistré : ses échéances sont dans les prévisions'); await onDone();
        } catch (e) { toast('danger', errorMessage(e)); }
      }}>Enregistrer</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <SelectField label="Entreprise" value={v.company} onChange={(e) => setV({ ...v, company: e.target.value })}>
          <option value="">— Autre (saisir le nom) —</option>{companies.data?.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</SelectField>
        {!v.company && <TextField label="Cocontractant" required value={v.counterparty} onChange={(e) => setV({ ...v, counterparty: e.target.value })} />}
        <TextField label="Objet" required value={v.label} onChange={(e) => setV({ ...v, label: e.target.value })} placeholder="Transport de fonds" />
        <TextField label="Montant (€)" required inputMode="numeric" value={v.amount} onChange={(e) => setV({ ...v, amount: e.target.value })} />
        <SelectField label="Fréquence" value={v.frequency} onChange={(e) => setV({ ...v, frequency: e.target.value })}><option value="hebdomadaire">Chaque semaine</option><option value="mensuel">Chaque mois</option></SelectField>
        <SelectField label="Compte débité" value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })}>{accounts.filter((a) => a.kind === 'prefecture').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</SelectField>
        <TextField label="Première échéance" type="date" required value={v.starts} onChange={(e) => setV({ ...v, starts: e.target.value })} />
        <TextField label="Fin (facultatif)" type="date" value={v.ends} onChange={(e) => setV({ ...v, ends: e.target.value })} />
      </div>
    </Modal>
  );
}

interface AccessReq { profile_id: string; discord_id: string; discord_username: string | null; first_name: string; last_name: string; service_name: string; request_note: string | null; requested_at: string }
function AccessTab({ accounts }: { accounts: OverviewAccount[] }) {
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.rpc('budget_access_requests')) as AccessReq[], []);
  const [attach, setAttach] = useState<AccessReq | null>(null);
  const [v, setV] = useState({ account: '', role: 'membre' });
  const guess = useMemo(() => (r: AccessReq) => accounts.find((a) => a.name.toLowerCase() === r.service_name.trim().toLowerCase())?.id ?? '', [accounts]);
  return (
    <Card title="Demandes d’accès des services publics" icon={<KeyRound />} description="Personnes connectées avec Discord qui demandent l’accès à l’espace de leur service. Vous pouvez aussi ajouter des membres depuis la page d’un compte.">
      <AsyncView state={q}>{(list) => list.length === 0 ? <p className="text-sm text-muted">Aucune demande en attente.</p> : (
        <ul className="divide-y divide-border">{list.map((r) => (
          <li key={r.profile_id} className="flex flex-wrap items-center gap-3 py-3">
            <div className="min-w-[220px] flex-1">
              <p className="font-medium">{r.service_name} — {r.first_name} {r.last_name.toUpperCase()}</p>
              <p className="text-xs text-muted">Discord {r.discord_username ?? ''} <span className="font-mono">{r.discord_id}</span> · {formatDateTime(r.requested_at)}{r.request_note ? ` · « ${r.request_note} »` : ''}</p>
            </div>
            <Button size="sm" onClick={() => { setAttach(r); setV({ account: guess(r), role: 'membre' }); }}>Rattacher</Button>
          </li>))}</ul>)}</AsyncView>
      {attach && <Modal open title={`Rattacher ${attach.first_name} ${attach.last_name.toUpperCase()}`} onClose={() => setAttach(null)} footer={<>
        <Button variant="secondary" onClick={() => setAttach(null)}>Annuler</Button>
        <Button disabled={!v.account} onClick={async () => {
          try { unwrap(await supabase.rpc('budget_member_add', { p_account: v.account, p_discord: attach.discord_id, p_name: `${attach.first_name} ${attach.last_name.toUpperCase()}`, p_role: v.role }));
            toast('success', 'Accès accordé'); setAttach(null); await q.reload(); } catch (e) { toast('danger', errorMessage(e)); }
        }}>Rattacher</Button></>}>
        <SelectField label="Compte du service" value={v.account} onChange={(e) => setV({ ...v, account: e.target.value })}>
          <option value="">— Choisir —</option>{accounts.filter((a) => a.kind === 'service').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</SelectField>
        <SelectField label="Rôle" value={v.role} onChange={(e) => setV({ ...v, role: e.target.value })}>
          <option value="membre">Membre (voit le budget, fait des demandes)</option><option value="responsable">Responsable (peut aussi ajouter des membres)</option></SelectField>
      </Modal>}
      <p className="mt-4 text-xs text-muted">Les comptes des services se créent dans l’onglet <Link className="underline" to="/budget?onglet=comptes">Comptes</Link>.</p>
    </Card>
  );
}
