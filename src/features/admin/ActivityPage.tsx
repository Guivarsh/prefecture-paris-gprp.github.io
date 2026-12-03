import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, Clock, MonitorSmartphone, MousePointerClick, UserX, Users } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { PageHeader, Card } from '@/components/ui/Card';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Avatar } from '@/components/ui/Avatar';
import { Modal } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';

export type Presence = 'en_ligne' | 'inactif' | 'hors_ligne' | 'jamais';
export interface ActivityRow {
  kind: 'compte' | 'jamais'; user_id: string | null; name: string; discord_username: string | null; avatar_url: string | null; photo_path: string | null;
  discord_id: string | null; account_status: string | null; role: string; first_login_at: string | null; last_login_at: string | null;
  last_seen_at: string | null; presence: Presence; path: string | null; label: string | null; target: string | null; device: string | null;
  on_page_since: string | null; actions_7d: number;
}
interface Detail {
  pages: { at: string; path: string; label: string | null; target: string | null }[];
  actions: { at: string; action: string; entity: string; module: string | null; result: string }[];
  pages_7d: number; days_active_30d: number;
}

const REFRESH_MS = 15_000;
export const PRESENCE: Record<Presence, { label: string; dot: string; tone: 'success' | 'warning' | 'neutral' | 'danger' }> = {
  en_ligne: { label: 'En ligne', dot: 'bg-emerald-500', tone: 'success' },
  inactif: { label: 'Inactif', dot: 'bg-amber-400', tone: 'warning' },
  hors_ligne: { label: 'Hors ligne', dot: 'bg-slate-400', tone: 'neutral' },
  jamais: { label: 'Jamais connecté', dot: 'bg-red-400', tone: 'danger' },
};
type Filter = 'tous' | 'en_ligne' | 'inactifs_7j' | 'jamais';

/** « à l'instant », « il y a 5 min », « il y a 3 h », « hier à 14:05 », sinon la date. */
export function ago(iso: string | null, now = Date.now()): string {
  if (!iso) return '—';
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 60) return 'à l’instant';
  if (s < 3600) return `il y a ${Math.floor(s / 60)} min`;
  if (s < 86400) return `il y a ${Math.floor(s / 3600)} h`;
  if (s < 172800) return `hier à ${formatDateTime(iso).split(' à ')[1] ?? ''}`;
  if (s < 30 * 86400) return `il y a ${Math.floor(s / 86400)} jours`;
  return formatDateTime(iso);
}

const VERBS: [RegExp, string][] = [
  [/(^|_)(create|insert|add)$/, 'Création'], [/(^|_)(update|edit)$/, 'Modification'], [/(^|_)(delete|remove|purge)$/, 'Suppression'],
  [/(^|_)save$/, 'Enregistrement'], [/(^|_)grant$/, 'Attribution'], [/(^|_)revoke$/, 'Retrait'], [/(^|_)submit$/, 'Dépôt'], [/(^|_)issue$/, 'Émission'],
  [/(^|_)send$/, 'Envoi'], [/(^|_)cancel$/, 'Annulation'], [/(^|_)(approve|validate)$/, 'Validation'], [/(^|_)adjust$/, 'Ajustement'],
  [/(^|_)review$/, 'Examen'], [/(^|_)(decide|decision)$/, 'Décision'], [/(^|_)(sign|countersign)$/, 'Signature'], [/(^|_)pay$/, 'Paiement'],
  [/(^|_)export$/, 'Export'], [/(^|_)reset$/, 'Réinitialisation'], [/(^|_)status$/, 'Changement de statut'], [/(^|_)raise$/, 'Déclenchement'], [/(^|_)lift$/, 'Levée'],
];
const ENTITIES: Record<string, string> = {
  tax_declarations: 'déclaration', tax_assessments: 'avis d’imposition', companies: 'entreprise', company_employees: 'salarié d’entreprise', company_access: 'accès entreprise',
  agents: 'agent', contracts: 'contrat', profiles: 'compte', user_permissions: 'permission', grade_permissions: 'permission de grade', grades: 'grade', services: 'service',
  budget_movements: 'mouvement budgétaire', budget_envelope_movements: 'enveloppe budgétaire', budget_requests: 'demande de moyens', budget_accounts: 'compte budgétaire',
  notification_events: 'notification Discord', org_units: 'organigramme', org_members: 'organigramme', rules_sections: 'règlement intérieur', tasks: 'tâche',
  visitors: 'visiteur', visits: 'visite', security_incidents: 'incident', security_alerts: 'alerte de sécurité', watchlist_entries: 'signalement',
  payslips: 'bulletin de paie', pay_hours: 'heures', announcements: 'information', documents: 'document', declaration_alerts: 'alerte de déclaration',
  discord_outbox: 'file Discord', convoy_orders: 'convoyage', licence_requests: 'licence', hr_absences: 'absence', hr_sanctions: 'sanction',
};
export function actionLabel(action: string, entity: string): string {
  const verb = VERBS.find(([re]) => re.test(action))?.[1] ?? action.replace(/_/g, ' ');
  const what = ENTITIES[entity] ?? entity.replace(/_/g, ' ');
  return `${verb} · ${what}`;
}

function Dot({ presence }: { presence: Presence }) {
  const p = PRESENCE[presence];
  return (
    <span className="relative inline-flex h-2.5 w-2.5" aria-label={p.label}>
      {presence === 'en_ligne' && <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-60 ${p.dot}`} />}
      <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${p.dot}`} />
    </span>
  );
}

function PageNow({ r }: { r: Pick<ActivityRow, 'label' | 'target' | 'path'> }) {
  if (!r.path) return <span className="text-muted">—</span>;
  return <span><span className="font-medium">{r.label ?? r.path}</span>{r.target && <span className="text-muted"> · {r.target}</span>}</span>;
}

export function ActivityPage() {
  const [rows, setRows] = useState<ActivityRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>('tous');
  const [open, setOpen] = useState<ActivityRow | null>(null);
  const [now, setNow] = useState(Date.now());

  const load = useCallback(async () => {
    try { setRows(unwrap(await supabase.rpc('admin_activity_list')) as ActivityRow[]); setError(null); setNow(Date.now()); }
    catch (e) { setError(errorMessage(e)); }
  }, []);
  useEffect(() => {
    void load();
    const t = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, REFRESH_MS);
    return () => window.clearInterval(t);
  }, [load]);

  const counts = useMemo(() => {
    const r = rows ?? [];
    const day = new Date(); day.setHours(0, 0, 0, 0);
    return {
      online: r.filter((x) => x.presence === 'en_ligne').length,
      idle: r.filter((x) => x.presence === 'inactif').length,
      today: r.filter((x) => x.last_seen_at && new Date(x.last_seen_at) >= day).length,
      stale: r.filter((x) => x.kind === 'compte' && (!x.last_seen_at || now - new Date(x.last_seen_at).getTime() > 7 * 86400_000)).length,
      never: r.filter((x) => x.kind === 'jamais').length,
    };
  }, [rows, now]);

  const visible = useMemo(() => {
    const order: Record<Presence, number> = { en_ligne: 0, inactif: 1, hors_ligne: 2, jamais: 3 };
    return (rows ?? []).filter((x) => filter === 'tous' || (filter === 'en_ligne' ? x.presence !== 'hors_ligne' && x.presence !== 'jamais'
      : filter === 'jamais' ? x.kind === 'jamais' : x.kind === 'compte' && (!x.last_seen_at || now - new Date(x.last_seen_at).getTime() > 7 * 86400_000)))
      .sort((a, b) => order[a.presence] - order[b.presence] || (b.last_seen_at ?? '').localeCompare(a.last_seen_at ?? '') || a.name.localeCompare(b.name, 'fr'));
  }, [rows, filter, now]);

  const columns: Column<ActivityRow>[] = [
    { key: 'name', header: 'Personne', value: (r) => `${r.name} ${r.discord_username ?? ''} ${r.role}`, render: (r) => (
      <div className="flex items-center gap-3">
        <span className="relative"><Avatar name={r.name} photoPath={r.photo_path} fallbackUrl={r.avatar_url} size="sm" />
          <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-0.5"><Dot presence={r.presence} /></span></span>
        <div className="min-w-0"><div className="truncate font-medium">{r.name}</div><div className="truncate text-xs text-muted">{r.role || r.discord_username || '—'}</div></div>
      </div>) },
    { key: 'presence', header: 'État', value: (r) => PRESENCE[r.presence].label, render: (r) => (
      <div><Badge tone={PRESENCE[r.presence].tone}>{PRESENCE[r.presence].label}</Badge>
        {r.presence !== 'jamais' && r.presence !== 'en_ligne' && <div className="mt-1 text-xs text-muted">vu {ago(r.last_seen_at, now)}</div>}</div>) },
    { key: 'page', header: 'En ce moment', value: (r) => `${r.label ?? ''} ${r.target ?? ''}`, render: (r) => r.presence === 'en_ligne' || r.presence === 'inactif'
      ? <div className="text-sm"><PageNow r={r} /><div className="text-xs text-muted">depuis {ago(r.on_page_since, now).replace('il y a ', '')}</div></div>
      : <span className="text-muted">—</span> },
    { key: 'login', header: 'Dernière connexion', value: (r) => r.last_login_at ?? '', render: (r) => r.kind === 'jamais'
      ? <span className="text-sm text-muted">Ne s’est jamais connecté</span>
      : <div className="text-sm">{ago(r.last_login_at, now)}<div className="text-xs text-muted">{formatDateTime(r.last_login_at)}</div></div> },
    { key: 'device', header: 'Appareil', value: (r) => r.device ?? '', render: (r) => <span className="text-sm">{r.device ?? '—'}</span> },
    { key: 'actions', header: 'Actions (7 j)', value: (r) => r.actions_7d, render: (r) => <span className="font-mono text-sm">{r.kind === 'jamais' ? '—' : r.actions_7d}</span> },
  ];

  const tiles: { key: Filter; label: string; value: number; icon: JSX.Element; hint: string }[] = [
    { key: 'en_ligne', label: 'En ligne', value: counts.online + counts.idle, icon: <Activity />, hint: `${counts.online} actifs, ${counts.idle} inactifs` },
    { key: 'tous', label: 'Vus aujourd’hui', value: counts.today, icon: <Users />, hint: 'Depuis minuit' },
    { key: 'inactifs_7j', label: 'Absents depuis 7 jours', value: counts.stale, icon: <Clock />, hint: 'Comptes sans visite récente' },
    { key: 'jamais', label: 'Jamais connectés', value: counts.never, icon: <UserX />, hint: 'Agents et dirigeants sans compte' },
  ];

  const filterSelect = (
    <select aria-label="Filtre" className="field-input w-auto" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
      <option value="tous">Tout le monde</option><option value="en_ligne">En ligne maintenant</option>
      <option value="inactifs_7j">Absents depuis 7 jours</option><option value="jamais">Ne s’est jamais connecté</option>
    </select>
  );

  return (
    <>
      <PageHeader eyebrow="Administration" title="Activité des comptes" subtitle="Présence en direct, dernière connexion et activité de chaque compte. Mise à jour automatique toutes les 15 secondes." />
      {error && <div className="mb-4"><Alert tone="danger">{error}</Alert></div>}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <button key={t.label} type="button" onClick={() => setFilter(t.key)}
            className={`rounded-xl border p-4 text-left transition hover:border-primary ${filter === t.key && t.key !== 'tous' ? 'border-primary bg-primary-soft' : 'border-border bg-surface'}`}>
            <div className="flex items-center justify-between text-muted [&_svg]:h-4 [&_svg]:w-4"><span className="text-xs font-medium uppercase tracking-wide">{t.label}</span>{t.icon}</div>
            <div className="mt-1 text-2xl font-bold">{rows ? t.value : '…'}</div>
            <div className="text-xs text-muted">{t.hint}</div>
          </button>
        ))}
      </div>
      <Card>
        {!rows ? <div className="flex justify-center py-10"><Spinner /></div> : (<>
          <div className="hidden md:block">
            <DataTable rows={visible} columns={columns} rowKey={(r) => r.user_id ?? `jamais-${r.discord_id}`} pageSize={25}
              onRowClick={(r) => { if (r.kind === 'compte') setOpen(r); }} searchPlaceholder="Rechercher une personne, un grade, un service…"
              empty={filter === 'jamais' ? 'Tout le monde s’est déjà connecté' : 'Personne pour ce filtre'} toolbar={filterSelect} />
          </div>
          <MobileList rows={visible} now={now} toolbar={filterSelect} onOpen={setOpen} />
        </>)}
      </Card>
      {open && <ActivityDetail row={rows?.find((r) => r.user_id === open.user_id) ?? open} now={now} onClose={() => setOpen(null)} />}
    </>
  );
}

/** Téléphone : une carte par personne au lieu du tableau. */
function MobileList({ rows, now, toolbar, onOpen }: { rows: ActivityRow[]; now: number; toolbar: JSX.Element; onOpen: (r: ActivityRow) => void }) {
  const [q, setQ] = useState('');
  const [limit, setLimit] = useState(30);
  const needle = q.trim().toLocaleLowerCase('fr');
  const list = needle ? rows.filter((r) => `${r.name} ${r.discord_username ?? ''} ${r.role}`.toLocaleLowerCase('fr').includes(needle)) : rows;
  return (
    <div className="space-y-3 md:hidden">
      <input className="field-input" type="search" placeholder="Rechercher une personne…" aria-label="Rechercher" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="flex items-center justify-between gap-2">{toolbar}<span className="text-xs text-muted">{list.length} personne{list.length > 1 ? 's' : ''}</span></div>
      {list.length === 0 ? <EmptyState title="Personne pour ce filtre" /> : (
        <ul className="space-y-2">
          {list.slice(0, limit).map((r) => {
            const live = r.presence === 'en_ligne' || r.presence === 'inactif';
            return (
              <li key={r.user_id ?? `jamais-${r.discord_id}`}>
                <button type="button" disabled={r.kind !== 'compte'} onClick={() => onOpen(r)}
                  className="w-full rounded-xl border border-border bg-surface p-3 text-left transition enabled:active:bg-surface-2">
                  <div className="flex items-center gap-3">
                    <span className="relative"><Avatar name={r.name} photoPath={r.photo_path} fallbackUrl={r.avatar_url} size="md" />
                      <span className="absolute -bottom-0.5 -right-0.5 rounded-full bg-surface p-0.5"><Dot presence={r.presence} /></span></span>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2"><span className="truncate font-medium">{r.name}</span><Badge tone={PRESENCE[r.presence].tone}>{PRESENCE[r.presence].label}</Badge></div>
                      <div className="truncate text-xs text-muted">{r.role || r.discord_username || '—'}</div>
                    </div>
                  </div>
                  {live && <div className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-sm"><PageNow r={r} />
                    <div className="text-xs text-muted">depuis {ago(r.on_page_since, now).replace('il y a ', '')}{r.device ? ` · ${r.device}` : ''}</div></div>}
                  <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted">
                    {r.kind === 'jamais' ? <span>Ne s’est jamais connecté</span> : <>
                      <span>Connexion : {ago(r.last_login_at, now)}</span>
                      {!live && <span>Vu : {ago(r.last_seen_at, now)}</span>}
                      {!live && r.device && <span>{r.device}</span>}
                      <span>{r.actions_7d} action{r.actions_7d > 1 ? 's' : ''} (7 j)</span></>}
                  </div>
                </button>
              </li>);
          })}
        </ul>)}
      {list.length > limit && <button type="button" className="w-full rounded-lg border border-border py-2 text-sm font-medium" onClick={() => setLimit(limit + 30)}>Afficher plus</button>}
    </div>
  );
}

function ActivityDetail({ row, now, onClose }: { row: ActivityRow; now: number; onClose: () => void }) {
  const [d, setD] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const load = async () => {
      try { const v = unwrap(await supabase.rpc('admin_activity_detail', { p_user: row.user_id })) as Detail; if (live) setD(v); }
      catch (e) { if (live) setError(errorMessage(e)); }
    };
    void load();
    const t = window.setInterval(() => void load(), REFRESH_MS);
    return () => { live = false; window.clearInterval(t); };
  }, [row.user_id]);
  const live = row.presence === 'en_ligne' || row.presence === 'inactif';

  return (
    <Modal open title={row.name} onClose={onClose} size="lg">
      <div className="space-y-5">
        <div className="flex items-center gap-4">
          <span className="relative"><Avatar name={row.name} photoPath={row.photo_path} fallbackUrl={row.avatar_url} size="lg" />
            <span className="absolute bottom-1 right-1 rounded-full bg-surface p-1"><Dot presence={row.presence} /></span></span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2"><Badge tone={PRESENCE[row.presence].tone}>{PRESENCE[row.presence].label}</Badge>
              {row.device && <span className="inline-flex items-center gap-1 text-xs text-muted"><MonitorSmartphone className="h-3.5 w-3.5" />{row.device}</span>}</div>
            <div className="mt-1 text-sm text-muted">{row.role || '—'}{row.discord_username && ` · @${row.discord_username}`}</div>
            {row.user_id && <Link to={`/admin/comptes/${row.user_id}`} className="text-sm font-medium text-primary hover:underline">Ouvrir la fiche du compte</Link>}
          </div>
        </div>

        {live && (
          <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-4">
            <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400">{row.presence === 'en_ligne' ? 'En ce moment' : 'Dernière page ouverte (site en arrière-plan)'}</div>
            <div className="mt-1 text-base"><PageNow r={row} /></div>
            <div className="text-xs text-muted">Sur cette page depuis {ago(row.on_page_since, now).replace('il y a ', '')} · dernier signal {ago(row.last_seen_at, now)}</div>
          </div>
        )}

        <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          {[
            ['Dernière connexion', ago(row.last_login_at, now)], ['Vu pour la dernière fois', ago(row.last_seen_at, now)],
            ['Jours actifs (30 j)', d ? String(d.days_active_30d) : '…'], ['Pages vues (7 j)', d ? String(d.pages_7d) : '…'],
          ].map(([k, v]) => <div key={k} className="rounded-lg bg-surface-2 px-3 py-2"><dt className="text-xs text-muted">{k}</dt><dd className="font-semibold">{v}</dd></div>)}
        </dl>
        {row.first_login_at && <p className="-mt-2 text-xs text-muted">Compte créé le {formatDateTime(row.first_login_at)}.</p>}

        {error && <Alert tone="danger">{error}</Alert>}
        {!d && !error ? <div className="flex justify-center py-6"><Spinner /></div> : d && (
          <div className="grid gap-5 lg:grid-cols-2">
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><MonitorSmartphone className="h-4 w-4" /> Pages consultées (24 h)</h3>
              {d.pages.length === 0 ? <EmptyState title="Aucune page sur les dernières 24 h" /> : (
                <ol className="max-h-80 overflow-y-auto pl-1">
                  {d.pages.map((p, i) => (
                    <li key={`${p.at}-${i}`} className="relative border-l border-border pb-3 pl-4 last:border-transparent">
                      <span className="absolute -left-[5px] top-1.5 h-2.5 w-2.5 rounded-full bg-primary ring-2 ring-surface" />
                      <div className="text-sm"><PageNow r={p} /></div>
                      <div className="text-xs text-muted">{formatDateTime(p.at).split(' à ')[1]} · {ago(p.at, now)}</div>
                    </li>))}
                </ol>)}
            </section>
            <section>
              <h3 className="mb-2 flex items-center gap-2 text-sm font-semibold"><MousePointerClick className="h-4 w-4" /> Dernières actions</h3>
              {d.actions.length === 0 ? <EmptyState title="Aucune action enregistrée" /> : (
                <ul className="max-h-80 divide-y divide-border overflow-y-auto rounded-lg border border-border">
                  {d.actions.map((a, i) => (
                    <li key={`${a.at}-${i}`} className="px-3 py-2">
                      <div className="text-sm font-medium">{actionLabel(a.action, a.entity)}{a.result !== 'success' && <span className="ml-2"><Badge tone="danger">échec</Badge></span>}</div>
                      <div className="text-xs text-muted">{formatDateTime(a.at)}{a.module ? ` · ${a.module}` : ''}</div>
                    </li>))}
                </ul>)}
            </section>
          </div>
        )}
      </div>
    </Modal>
  );
}
