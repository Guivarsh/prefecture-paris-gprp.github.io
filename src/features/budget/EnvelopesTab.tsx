import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Coins, Landmark, PiggyBank, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, StatCard } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge } from '@/components/ui/Feedback';
import { DataTable } from '@/components/ui/DataTable';
import { formatDateTime, formatEuro } from '@/lib/format';
import { ENVELOPE_MOVEMENT_KIND, type Envelope, type EnvelopeMovement, type EnvelopesAccount } from './api';
import { Amount, EnvelopeAdjustModal, EnvelopeCards, SavingsModal, type SavingsAction } from './components';

/** Enveloppes des services : plafonds alloués à la main, séparés des comptes bancaires. */
export function EnvelopesTab() {
  const { can } = useAuth();
  const manage = can({ all: ['budget.manage'] });
  const [adjust, setAdjust] = useState<{ e: Envelope; account: string; mode: 'add' | 'remove' } | null>(null);
  const [filter, setFilter] = useState('');
  const [savings, setSavings] = useState<{ e: Envelope; a: EnvelopesAccount; action: SavingsAction } | null>(null);
  const q = useQuery(async () => {
    const [o, m] = await Promise.all([
      supabase.rpc('budget_envelopes_overview'),
      supabase.from('budget_envelope_movements').select('*').order('created_at', { ascending: false }).limit(300),
    ]);
    return { accounts: unwrap(o) as EnvelopesAccount[], movements: unwrap(m) as EnvelopeMovement[] };
  }, []);
  // Mise à jour en direct : une autre personne peut allouer au même moment.
  useEffect(() => {
    const ch = supabase.channel(`env-${crypto.randomUUID()}`)
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'budget_envelope_movements' }, () => void q.reload()).subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [q.reload]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <AsyncView state={q}>{({ accounts, movements }) => {
      const all = accounts.flatMap((a) => a.envelopes.map((e) => ({ ...e, account: a })));
      const sum = (k: string) => all.filter((e) => e.kind === k && e.account.kind === 'service').reduce((s, e) => s + e.balance, 0);
      const envName = (id: string) => { const e = all.find((x) => x.id === id); return e ? `${e.account.name} · ${e.name}` : '—'; };
      const rows = movements.filter((m) => !filter || m.account_id === filter);
      return (
        <div className="space-y-6">
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard label="Enveloppes Salaires des services" icon={<PiggyBank />} value={formatEuro(sum('salaires'))} />
            <StatCard label="Enveloppes Moyens des services" icon={<Wallet />} value={formatEuro(sum('moyens'))} />
            <StatCard label="Économies des services" icon={<Coins />} value={formatEuro(sum('economies'))} hint="Mises de côté, plafonnées par mois" />
            <StatCard label="Compte Préfecture" icon={<Landmark />} value={formatEuro(accounts.find((a) => a.kind === 'prefecture')?.total ?? 0)}
              hint="Paye les demandes accordées avec virement" />
          </div>
          <p className="text-sm text-muted">
            Une enveloppe est un plafond de dépenses accordé à un service, distinct de son compte bancaire. Chaque demande accordée est prélevée
            sur l’enveloppe Salaires (demande de salaires) ou Moyens (toute autre demande). Chaque service a aussi une case Économies : on y met de côté
            du budget (nouveau ou non dépensé), dans la limite d’un plafond mensuel, puis on l’utilise quand le service en a besoin.
          </p>
          <div className="grid gap-4 lg:grid-cols-2">{accounts.map((a) => (
            <Card key={a.id} title={a.name} icon={a.kind === 'prefecture' ? <Landmark /> : undefined}
              actions={<Link className="text-sm underline" to={`/budget/compte/${a.id}`}>{a.kind === 'prefecture' ? `Compte : ${formatEuro(a.total)}` : 'Voir le service'}</Link>}>
              <EnvelopeCards envelopes={a.envelopes} onAdjust={manage ? (e, mode) => setAdjust({ e, account: a.name, mode }) : undefined}
                onSavings={manage ? (e, action) => setSavings({ e, a, action }) : undefined} />
            </Card>))}
          </div>
          <Card title="Historique des enveloppes" description="Registre immuable : allocations, réductions, demandes accordées, salaires versés.">
            <DataTable rows={rows} rowKey={(m) => m.id} empty="Aucun mouvement d’enveloppe"
              toolbar={<select aria-label="Service" className="field-input w-auto" value={filter} onChange={(e) => setFilter(e.target.value)}>
                <option value="">Tous les comptes</option>{accounts.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>}
              columns={[
                { key: 'd', header: 'Date', value: (m) => m.created_at, render: (m) => <span className="whitespace-nowrap text-xs">{formatDateTime(m.created_at)}</span> },
                { key: 'e', header: 'Enveloppe', value: (m) => envName(m.envelope_id), render: (m) => <span className="font-medium">{envName(m.envelope_id)}</span> },
                { key: 'k', header: 'Opération', value: (m) => ENVELOPE_MOVEMENT_KIND[m.kind] ?? m.kind, render: (m) => <Badge>{ENVELOPE_MOVEMENT_KIND[m.kind] ?? m.kind}</Badge> },
                { key: 'l', header: 'Libellé', value: (m) => m.label, render: (m) => <>{m.request_id ? <Link className="underline" to={`/budget/demande/${m.request_id}`}>{m.label}</Link> : m.label}
                  {m.created_by_name && <span className="block text-xs text-muted">{m.created_by_name}</span>}</> },
                { key: 'a', header: 'Montant', value: (m) => m.amount, render: (m) => <Amount value={m.amount} className={m.amount > 0 ? 'text-success' : ''} />, className: 'text-right' },
              ]} />
          </Card>
          {savings && <SavingsModal envelope={savings.e} envelopes={savings.a.envelopes} accountId={savings.a.id} accountName={savings.a.name} action={savings.action}
            onClose={() => setSavings(null)} onDone={q.reload} />}
          {adjust && <EnvelopeAdjustModal envelope={adjust.e} accountName={adjust.account} mode={adjust.mode} onClose={() => setAdjust(null)} onDone={q.reload} />}
        </div>
      );
    }}</AsyncView>
  );
}
