import { useMemo, useState } from 'react';
import { BadgeCheck, Banknote, ChevronLeft, ChevronRight, Clock, Eye, PenLine, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card, StatCard } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatEuro } from '@/lib/format';
import { addWeeks, periodOf, periodRange } from '@/lib/period';
import type { Agent, PayCalc, PayHours, Payslip } from '@/types/db';
import { PayslipViewer } from './PayslipViewer';

interface PreviewRow { agent_id: string; agent_name: string; hours_id: string; rate_source: string; calc: PayCalc; existing_payslip: string | null; existing_status: string | null }
const n = (x: number) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(x);

export function PayrollPage() {
  const { can } = useAuth();
  const toast = useToast();
  const [period, setPeriod] = useState(() => addWeeks(periodOf(new Date()), -1));
  const [entry, setEntry] = useState<{ agent: Agent; hours?: PayHours } | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<null | 'validate' | 'pay'>(null);
  const [correct, setCorrect] = useState<Payslip | null>(null);
  const [view, setView] = useState<Payslip | null>(null);
  const canHours = can({ all: ['paie.hours'] }), canValidate = can({ all: ['paie.validate'] }), canPay = can({ all: ['paie.pay'] });

  const q = useQuery(async () => {
    const [a, h, s, p] = await Promise.all([
      supabase.from('agents').select('*').is('departure_date', null).order('last_name'),
      supabase.from('pay_hours').select('*').eq('period', period),
      supabase.from('payslips').select('*').eq('period', period).order('version', { ascending: false }),
      supabase.rpc('pay_preview', { p_period: period }),
    ]);
    return { agents: unwrap(a) as Agent[], hours: unwrap(h) as PayHours[], slips: unwrap(s) as Payslip[], preview: (unwrap(p) ?? []) as PreviewRow[] };
  }, [period]);

  const totals = useMemo(() => {
    const d = q.data; if (!d) return null;
    const active = d.slips.filter((x) => x.status !== 'remplace');
    return { hours: d.hours.reduce((t, h) => t + Number(h.hours), 0), toValidate: d.preview.filter((p) => !p.existing_payslip).reduce((t, p) => t + p.calc.brut, 0),
      validated: active.filter((x) => x.status === 'valide').reduce((t, x) => t + x.amount, 0), paid: active.filter((x) => x.status === 'paye').reduce((t, x) => t + x.amount, 0) };
  }, [q.data]);

  return (
    <>
      <PageHeader eyebrow="Paie" title="Heures et rémunérations" subtitle="Saisie hebdomadaire des heures, calcul détaillé, validation et paiement des bulletins." />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <Button variant="secondary" aria-label="Semaine précédente" onClick={() => { setPeriod(addWeeks(period, -1)); setSelected(new Set()); }}><ChevronLeft /></Button>
        <div className="min-w-[220px] rounded-lg border border-border bg-surface px-4 py-2 text-center shadow-sm">
          <p className="text-sm font-semibold">Semaine {Number(period.slice(6))} — {period.slice(0, 4)}</p><p className="text-xs text-muted">{periodRange(period)}</p>
        </div>
        <Button variant="secondary" aria-label="Semaine suivante" onClick={() => { setPeriod(addWeeks(period, 1)); setSelected(new Set()); }}><ChevronRight /></Button>
      </div>
      {totals && <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Heures saisies" value={n(totals.hours)} icon={<Clock />} />
        <StatCard label="À valider" value={formatEuro(totals.toValidate)} icon={<PenLine />} />
        <StatCard label="Validé, à verser" value={formatEuro(totals.validated)} icon={<BadgeCheck />} />
        <StatCard label="Versé" value={formatEuro(totals.paid)} icon={<Wallet />} />
      </div>}
      <AsyncView state={q}>{({ agents, hours, slips, preview }) => {
        const rows = agents.map((a) => ({ a, h: hours.find((x) => x.agent_id === a.id), p: preview.find((x) => x.agent_id === a.id),
          slip: slips.find((x) => x.agent_id === a.id && x.status !== 'remplace') }));
        const validatable = rows.filter((r) => r.p && !r.slip && r.p.calc.taux != null);
        const payable = rows.filter((r) => r.slip?.status === 'valide' && selected.has(r.slip.id));
        // Cases cochables : bulletins à valider (agent) et bulletins validés à payer (bulletin).
        const selectable = rows.flatMap(({ a, p, slip }) => (!slip && p && canValidate ? [a.id] : slip?.status === 'valide' && canPay ? [slip.id] : []));
        const allSelected = selectable.length > 0 && selectable.every((k) => selected.has(k));
        const toggleAll = () => setSelected(allSelected ? new Set() : new Set(selectable));
        return (
          <Card padded={false} title="Agents en poste" icon={<Banknote />} actions={<>
            {selectable.length > 0 && <Button size="sm" variant="ghost" onClick={toggleAll}>{allSelected ? 'Tout désélectionner' : `Tout sélectionner (${selectable.length})`}</Button>}
            {canValidate && <Button size="sm" disabled={![...selected].some((id) => validatable.some((r) => r.a.id === id))} onClick={() => setConfirm('validate')}>Valider les bulletins sélectionnés</Button>}
            {canPay && <Button size="sm" variant="secondary" disabled={payable.length === 0} onClick={() => setConfirm('pay')}>Marquer comme payés</Button>}
          </>}>
            {agents.length === 0 ? <div className="p-5"><EmptyState title="Aucun agent en poste">Enregistrez le personnel dans Ressources humaines.</EmptyState></div> : (
              <div className="overflow-x-auto"><table className="w-full min-w-[860px] text-sm">
                <thead className="border-b border-border bg-surface-2 text-xs text-muted"><tr>
                  <th className="w-10 px-4 py-2.5">{selectable.length > 0 &&
                    <input type="checkbox" aria-label="Tout sélectionner" checked={allSelected} onChange={toggleAll} />}</th>
                  <th className="px-2 py-2.5 text-left font-medium">Agent</th><th className="px-2 text-right font-medium">Heures</th>
                  <th className="px-2 text-right font-medium">Taux</th><th className="px-2 text-right font-medium">Salaire</th>
                  <th className="px-2 text-right font-medium">Prime / bonus</th><th className="px-2 text-right font-medium">Retenues</th>
                  <th className="px-2 text-right font-medium">Net</th><th className="px-2 font-medium">Bulletin</th><th className="px-4" />
                </tr></thead>
                <tbody>{rows.map(({ a, h, p, slip }) => {
                  const c = slip ? slip.snapshot : p?.calc;
                  const key = slip?.status === 'valide' ? slip.id : a.id;
                  return (
                    <tr key={a.id} className="border-t border-border first:border-t-0">
                      <td className="px-4 py-3">{((!slip && p && canValidate) || (slip?.status === 'valide' && canPay)) &&
                        <input type="checkbox" aria-label={`Sélectionner ${a.first_name} ${a.last_name}`} checked={selected.has(key)}
                          onChange={(e) => { const s = new Set(selected); if (e.target.checked) s.add(key); else s.delete(key); setSelected(s); }} />}</td>
                      <td className="px-2 py-3"><p className="font-medium">{a.first_name} {a.last_name.toUpperCase()}</p>
                        {p && <p className="text-xs text-muted">{p.rate_source}</p>}</td>
                      <td className="tabular px-2 text-right">{h ? `${n(Number(h.hours))} h` : <span className="text-muted">—</span>}
                        {c && c.heuresPayees < c.heures && <p className="text-xs text-warning">payées : {n(c.heuresPayees)} h</p>}</td>
                      <td className="tabular px-2 text-right">{c?.taux != null ? formatEuro(c.taux) : (p ? <span className="text-danger">aucun</span> : '—')}</td>
                      <td className="tabular px-2 text-right">{c ? formatEuro(c.salaire) : '—'}</td>
                      <td className="tabular px-2 text-right">{c ? <>{formatEuro(c.prime + c.bonus)}{c.primeNom && <p className="text-xs text-muted">{c.primeNom}</p>}</> : '—'}</td>
                      <td className="tabular px-2 text-right">{c && c.totalRetenues > 0 ? `−${formatEuro(c.totalRetenues)}` : '—'}</td>
                      <td className="tabular px-2 text-right font-semibold">{c ? formatEuro(c.brut) : '—'}{c?.plafonne && <p className="text-xs text-warning">plafonné</p>}</td>
                      <td className="px-2">{slip ? <Badge tone={slip.status === 'paye' ? 'success' : 'info'}>{slip.status === 'paye' ? 'Payé' : 'Validé'}{slip.version > 1 && ` v${slip.version}`}</Badge>
                        : p ? <Badge tone="warning">À valider</Badge> : <Badge>Pas de saisie</Badge>}</td>
                      <td className="px-4 text-right"><div className="flex justify-end gap-1">
                        {!slip && canHours && <Button size="sm" variant="secondary" onClick={() => setEntry({ agent: a, hours: h })}>{h ? 'Modifier' : 'Saisir'}</Button>}
                        {slip && <Button size="sm" variant="ghost" aria-label="Voir le bulletin" onClick={() => setView(slip)}><Eye /></Button>}
                        {slip && canValidate && <Button size="sm" variant="ghost" onClick={() => setCorrect(slip)}>Corriger</Button>}
                      </div></td>
                    </tr>);
                })}</tbody>
              </table></div>)}
            {confirm === 'validate' && <ConfirmDialog open title="Valider les bulletins" confirmLabel="Valider"
              message={<>Bulletins de {validatable.filter((r) => selected.has(r.a.id)).length} agent(s) pour un total de{' '}
                <strong>{formatEuro(validatable.filter((r) => selected.has(r.a.id)).reduce((t, r) => t + (r.p?.calc.brut ?? 0), 0))}</strong>.
                Les montants seront figés : un changement de taux ultérieur ne les modifiera pas.</>}
              onClose={() => setConfirm(null)} onConfirm={async () => {
                const ids = validatable.filter((r) => selected.has(r.a.id)).map((r) => r.a.id);
                const k = unwrap(await supabase.rpc('pay_validate', { p_period: period, p_agents: ids }));
                toast('success', `${k} bulletin(s) validé(s)`); setSelected(new Set()); await q.reload();
              }} />}
            {confirm === 'pay' && <ConfirmDialog open title="Enregistrer le paiement" confirmLabel="Marquer comme payés"
              message={<>{payable.length} bulletin(s), total <strong>{formatEuro(payable.reduce((t, r) => t + (r.slip?.amount ?? 0), 0))}</strong>.</>}
              onClose={() => setConfirm(null)} onConfirm={async () => {
                unwrap(await supabase.rpc('pay_mark_paid', { p_ids: payable.map((r) => r.slip!.id) }));
                toast('success', 'Paiement enregistré'); setSelected(new Set()); await q.reload();
              }} />}
          </Card>
        );
      }}</AsyncView>
      {entry && <HoursModal period={period} agent={entry.agent} hours={entry.hours} onClose={() => setEntry(null)} onDone={q.reload} />}
      {correct && <HoursModal period={period} agent={null} slip={correct} onClose={() => setCorrect(null)} onDone={q.reload} />}
      {view && <PayslipViewer slip={view} onClose={() => setView(null)} />}
      {!canHours && !canValidate && <div className="mt-4"><Alert tone="info">Consultation seule.</Alert></div>}
    </>
  );
}

/** Saisie des heures (ou correction d'un bulletin validé : nouvelle version). */
function HoursModal({ period, agent, hours, slip, onClose, onDone }: {
  period: string; agent: Agent | null; hours?: PayHours; slip?: Payslip; onClose: () => void; onDone: () => Promise<void>;
}) {
  const toast = useToast();
  const src = slip?.snapshot;
  const [v, setV] = useState({
    hours: String(src?.heures ?? hours?.hours ?? ''), bonus: String(src?.bonus ?? hours?.bonus ?? 0), bonusReason: src?.bonusMotif ?? hours?.bonus_reason ?? '',
    deduction: String(slip ? (src?.retenues.find((r) => r.nom === 'Retenue individuelle')?.montant ?? 0) : hours?.deduction ?? 0),
    deductionReason: src?.retenueMotif ?? hours?.deduction_reason ?? '', note: hours?.note ?? '', reason: '',
  });
  const [busy, setBusy] = useState(false);
  const h = Number(v.hours.replace(',', '.')), b = Number(v.bonus || 0), d = Number(v.deduction || 0);
  const errors = [
    !(Number.isFinite(h) && h >= 0 && h <= 168) && 'Heures : nombre entre 0 et 168',
    !(Number.isInteger(b) && b >= 0) && 'Bonus : montant entier positif',
    b > 0 && !v.bonusReason.trim() && 'Motif du bonus obligatoire',
    !(Number.isInteger(d) && d >= 0) && 'Retenue : montant entier positif',
    d > 0 && !v.deductionReason.trim() && 'Motif de la retenue obligatoire',
    (slip || hours) && !v.reason.trim() && 'Motif de la modification obligatoire',
  ].filter(Boolean) as string[];
  const name = slip ? slip.snapshot.agent.nom : `${agent!.first_name} ${agent!.last_name.toUpperCase()}`;
  return (
    <Modal open title={slip ? `Corriger le bulletin ${slip.ref}` : `Heures de ${name}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={async () => {
        setBusy(true);
        try {
          if (slip) unwrap(await supabase.rpc('pay_correct', { p_payslip: slip.id, p_hours: h, p_bonus: b, p_bonus_reason: v.bonusReason || null,
            p_deduction: d, p_deduction_reason: v.deductionReason || null, p_reason: v.reason }));
          else unwrap(await supabase.rpc('pay_set_hours', { p_agent: agent!.id, p_period: period, p_hours: h, p_note: v.note || null, p_bonus: b,
            p_bonus_reason: v.bonusReason || null, p_deduction: d, p_deduction_reason: v.deductionReason || null, p_reason: v.reason || null }));
          toast('success', slip ? 'Bulletin corrigé (nouvelle version)' : 'Heures enregistrées'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      {slip && <Alert tone="info">Le bulletin actuel (v{slip.version}) est conservé ; une version corrigée est créée au même taux ({formatEuro(slip.snapshot.taux ?? 0)}/h).</Alert>}
      <p className="text-sm text-muted">{name} — {period} ({periodRange(period)})</p>
      <TextField label="Heures de service" required inputMode="decimal" value={v.hours} onChange={(e) => setV({ ...v, hours: e.target.value })} />
      <div className="grid gap-3 sm:grid-cols-2">
        <TextField label="Bonus (€)" inputMode="numeric" value={v.bonus} onChange={(e) => setV({ ...v, bonus: e.target.value })} />
        <TextField label="Motif du bonus" value={v.bonusReason} onChange={(e) => setV({ ...v, bonusReason: e.target.value })} />
        <TextField label="Retenue (€)" inputMode="numeric" value={v.deduction} onChange={(e) => setV({ ...v, deduction: e.target.value })} />
        <TextField label="Motif de la retenue" value={v.deductionReason} onChange={(e) => setV({ ...v, deductionReason: e.target.value })} />
      </div>
      {!slip && <TextArea label="Note" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} />}
      {(slip || hours) && <TextArea label="Motif de la modification" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />}
      {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
    </Modal>
  );
}
