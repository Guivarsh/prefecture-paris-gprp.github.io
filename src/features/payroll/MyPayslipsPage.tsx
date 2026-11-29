import { useState } from 'react';
import { Eye, Receipt } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { formatEuro } from '@/lib/format';
import { periodRange } from '@/lib/period';
import type { PayHours, Payslip } from '@/types/db';
import { PayslipViewer } from './PayslipViewer';

export function MyPayslipsPage() {
  const { profile } = useAuth();
  const [view, setView] = useState<Payslip | null>(null);
  const q = useQuery(async () => {
    const me = unwrap(await supabase.from('agents').select('id').eq('discord_id', profile?.discord_id ?? '').maybeSingle()) as { id: string } | null;
    if (!me) return { slips: [] as Payslip[], hours: [] as PayHours[] };
    const [s, h] = await Promise.all([
      supabase.from('payslips').select('*').eq('agent_id', me.id).order('period', { ascending: false }).order('version', { ascending: false }),
      supabase.from('pay_hours').select('*').eq('agent_id', me.id).order('period', { ascending: false }).limit(20),
    ]);
    return { slips: unwrap(s) as Payslip[], hours: unwrap(h) as PayHours[] };
  }, [profile?.discord_id]);
  return (
    <>
      <PageHeader eyebrow="Espace personnel" title="Mes bulletins de paie" subtitle="Bulletins validés et heures déclarées vous concernant." />
      <AsyncView state={q}>{({ slips, hours }) => (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <Card title="Bulletins" icon={<Receipt />}>
            {slips.length === 0 ? <EmptyState title="Aucun bulletin">Vos bulletins apparaîtront ici après validation par le service paie.</EmptyState> : (
              <ul className="divide-y divide-border">{slips.map((s) => (
                <li key={s.id} className={`flex flex-wrap items-center gap-3 py-3 ${s.status === 'remplace' ? 'opacity-60' : ''}`}>
                  <div className="min-w-0 flex-1">
                    <p className="font-medium">Semaine {Number(s.period.slice(6))} — {s.period.slice(0, 4)} <span className="text-xs font-normal text-muted">{periodRange(s.period)}</span></p>
                    <p className="text-xs text-muted">{s.ref}{s.version > 1 && ` · version ${s.version}`}{s.correction_reason && ` · ${s.correction_reason}`}</p>
                  </div>
                  <span className="tabular font-semibold">{formatEuro(s.amount)}</span>
                  <Badge tone={s.status === 'paye' ? 'success' : s.status === 'valide' ? 'info' : 'neutral'}>{s.status === 'paye' ? 'Payé' : s.status === 'valide' ? 'À verser' : 'Remplacé'}</Badge>
                  <Button size="sm" variant="secondary" onClick={() => setView(s)}><Eye /> Lire</Button>
                </li>))}</ul>)}
          </Card>
          <Card title="Heures déclarées">
            {hours.length === 0 ? <p className="text-sm text-muted">Aucune saisie.</p> : (
              <ul className="space-y-1 text-sm">{hours.map((h) => <li key={h.id} className="flex justify-between"><span>{h.period}</span><span className="tabular">{h.hours} h</span></li>)}</ul>)}
          </Card>
        </div>)}</AsyncView>
      {view && <PayslipViewer slip={view} onClose={() => setView(null)} />}
    </>
  );
}
