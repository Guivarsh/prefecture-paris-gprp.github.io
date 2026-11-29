import { Link } from 'react-router-dom';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { useQuery, unwrap } from '@/lib/useQuery';
import { supabase } from '@/lib/supabase';
import { useNotifications } from '@/features/notifications/useNotifications';
import { NAVIGATION } from '@/components/layout/navigation';
import { Alert, EmptyState } from '@/components/ui/Feedback';
import { formatDateTime, formatPeriod } from '@/lib/format';

/** Chaque widget n'interroge la base que si l'utilisateur possède la permission :
 *  aucune donnée confidentielle n'est demandée pour un utilisateur non autorisé
 *  (et la RLS la refuserait de toute façon). */
function Stat({ label, value, to }: { label: string; value: number | string; to?: string }) {
  const body = (<><p className="text-sm text-muted">{label}</p><p className="mt-1 text-2xl font-bold">{value}</p></>);
  return <div className="rounded-lg border border-border bg-surface p-4">{to ? <Link to={to} className="block hover:underline">{body}</Link> : body}</div>;
}

function PendingAccounts() {
  const count = useQuery(async () => {
    const r = await supabase.from('profiles').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    if (r.error) throw r.error; return r.count ?? 0;
  }, []);
  return <Stat label="Comptes en attente d’approbation" value={count.data ?? '…'} to="/admin/comptes" />;
}

function DeclarationsToReview() {
  const q = useQuery(async () => {
    const r = await supabase.from('tax_declarations').select('id', { count: 'exact', head: true }).eq('status', 'submitted');
    if (r.error) throw r.error; return r.count ?? 0;
  }, []);
  return <Stat label="Déclarations à traiter" value={q.data ?? '…'} to="/fiscalite/declarations" />;
}

export function DashboardPage() {
  const { profile, can, companies } = useAuth();
  const { items, unread } = useNotifications(5);
  const approved = profile?.status === 'approved';
  const shortcuts = NAVIGATION.flatMap((g) => g.items).filter((i) => i.to !== '/' && i.check && can(i.check));

  return (
    <>
      <PageHeader title={`Bonjour${profile?.rp_name ? `, ${profile.rp_name}` : ''}`} subtitle="Tableau de bord personnalisé selon vos droits" />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Notifications non lues" value={unread} to="/notifications" />
        {can({ any: ['admin.users'] }) && <PendingAccounts />}
        {can({ any: ['finance.declarations'] }) && <DeclarationsToReview />}
      </div>
      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Dernières notifications">
          {items.length === 0 ? <EmptyState title="Aucune notification" /> : (
            <ul className="space-y-2 text-sm">{items.map((n) => (
              <li key={n.id} className="flex justify-between gap-3">
                <span className={n.read_at ? 'text-muted' : 'font-medium'}>{n.link ? <Link to={n.link} className="hover:underline">{n.title}</Link> : n.title}</span>
                <span className="shrink-0 text-xs text-muted">{formatDateTime(n.created_at)}</span>
              </li>))}
            </ul>)}
        </Card>
        {companies.length > 0 && <MyCompaniesCard />}
        {approved && (
          <Card title="Accès rapides">
            {shortcuts.length === 0 ? (
              <Alert tone="info">Aucun module ne vous est encore attribué. Les permissions sont accordées par l’administration.</Alert>
            ) : (
              <div className="flex flex-wrap gap-2">{shortcuts.map((s) => (
                <Link key={s.to} to={s.to} className="rounded-md border border-border px-3 py-1.5 text-sm hover:bg-surface-2">{s.label}</Link>))}
              </div>
            )}
          </Card>
        )}
      </div>
    </>
  );
}

function MyCompaniesCard() {
  const { companies } = useAuth();
  const info = useQuery(async () => unwrap(await supabase.rpc('declaration_period_info')) as { period: string; deadline: string; open: boolean }, []);
  return (
    <Card title="Mes entreprises">
      {info.data && (
        <p className="mb-3 text-sm">Période à déclarer : <strong>{formatPeriod(info.data.period)}</strong> — échéance {formatDateTime(info.data.deadline)}
          {!info.data.open && <span className="text-danger"> (échéance dépassée)</span>}</p>)}
      <ul className="space-y-1 text-sm">{companies.map((c) => (
        <li key={c.company_id}><Link className="text-primary underline" to={`/entreprise/${c.company_id}`}>{c.name}</Link>
          <span className="text-muted"> · {c.code} · {c.role === 'dirigeant' ? 'Dirigeant' : 'Accès exceptionnel'}</span></li>))}
      </ul>
    </Card>
  );
}
