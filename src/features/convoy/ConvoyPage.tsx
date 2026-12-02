import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { CalendarClock, CalendarPlus, CheckCheck, Landmark, Printer, Truck, Wallet } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card, PageHeader } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { DataTable } from '@/components/ui/DataTable';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime, formatEuro } from '@/lib/format';
import { dayKey, dayLabel, timeLabel } from '@/features/calendar/dates';
import { Kpi, Tabs, useTab } from '@/features/mgmt/ui';
import { DEPOSIT_STATUS, listDeposits, listOrders, listSlots, totals, type ConvoyDeposit, type ConvoyOrder, type ConvoySlot } from './api';
import { DayTimeFields, DirectionBadge, futureIso, OrderDetail, OrderStatusBadge, PassageModal } from './components';

const TABS = ['collectes', 'plages', 'depots', 'bulletin'] as const;
const FILTERS = { encours: 'En cours', adeposer: 'À déposer', tout: 'Toutes' } as const;

/** Espace du convoyeur de fonds (entreprise désignée). */
export function ConvoyPage() {
  const { id = '' } = useParams();
  const { companies, can } = useAuth();
  const [tab, setTab] = useTab(TABS, 'collectes');
  const [filter, setFilter] = useState<keyof typeof FILTERS>('encours');
  const [open, setOpen] = useState<ConvoyOrder | null>(null);
  const [passage, setPassage] = useState<ConvoyOrder | null>(null);
  const [deposit, setDeposit] = useState(false);
  const member = companies.some((c) => c.company_id === id);
  const q = useQuery(async () => {
    const [orders, deposits, slots, co] = await Promise.all([listOrders(id), listDeposits(id), listSlots(id),
      supabase.from('companies').select('name, code, convoyeur').eq('id', id).maybeSingle()]);
    return { orders, deposits, slots, company: co.data as { name: string; code: string; convoyeur: boolean } | null };
  }, [id]);
  return (
    <AsyncView state={q}>{(d) => {
      const toDeposit = d.orders.filter((o) => o.status === 'effectue' && !o.deposit_id);
      const t = totals(toDeposit);
      const rows = d.orders.filter((o) => (filter === 'encours' ? o.status === 'a_planifier' || o.status === 'planifie' : filter === 'adeposer' ? o.status === 'effectue' && !o.deposit_id : true));
      const pending = d.deposits.filter((x) => x.status === 'prevu');
      const canAct = member;
      return (
        <>
          <PageHeader eyebrow="Convoyage de fonds" title={d.company?.name ?? 'Convoyeur'}
            subtitle={<>Collectes auprès des entreprises, plages de rendez-vous et dépôts à la Préfecture.{member && <> · <Link className="text-primary hover:underline" to={`/entreprise/${id}`}>Espace de l’entreprise</Link></>}</>}
            actions={canAct && <Button disabled={toDeposit.length === 0} onClick={() => setDeposit(true)}><CheckCheck /> Valider la collecte</Button>} />
          {d.company && !d.company.convoyeur && <Alert tone="warning" title="Entreprise non désignée">Cette entreprise n’est plus convoyeur de fonds : l’historique reste consultable.</Alert>}
          {!member && can({ any: ['convoy.manage', 'finance.read'] }) && <Alert tone="info">Vue de la Préfecture (lecture seule).</Alert>}
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Kpi label="Rendez-vous à prendre" value={d.orders.filter((o) => o.status === 'a_planifier').length} icon={<CalendarClock />} hint="par les entreprises" tone="warning" />
            <Kpi label="Rendez-vous à venir" value={d.orders.filter((o) => o.status === 'planifie').length} icon={<Truck />} />
            <Kpi label="Passages à déposer" value={toDeposit.length} icon={<Wallet />} hint={toDeposit.length ? `${formatEuro(t.net)} net à déposer` : 'aucun'} tone={toDeposit.length ? 'success' : 'default'} />
            <Kpi label="Dépôts prévus" value={pending.length} icon={<Landmark />} hint={pending[0] ? `prochain le ${formatDateTime(pending[0].scheduled_at)}` : undefined} />
          </div>
          <Tabs tabs={TABS} value={tab} onChange={setTab} labels={{ collectes: 'Collectes', plages: 'Plages horaires', depots: 'Dépôts', bulletin: 'Bulletin de collecte' }}
            counts={{ collectes: d.orders.filter((o) => o.status === 'planifie' || o.status === 'a_planifier').length, depots: pending.length }} />
          {tab === 'collectes' && (
            <Card title="Collectes" actions={<select aria-label="Filtre" className="field-input w-auto" value={filter} onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}>
              {Object.entries(FILTERS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>}>
              <DataTable rows={rows} rowKey={(o) => o.id} onRowClick={setOpen} empty="Aucune collecte" columns={[
                { key: 'rdv', header: 'Rendez-vous', value: (o) => o.appointment_at ?? '9', render: (o) => o.appointment_at ? <span>{formatDateTime(o.appointment_at)}<span className="block text-xs text-muted">{o.place}</span></span> : <span className="text-muted">—</span> },
                { key: 'co', header: 'Entreprise', value: (o) => o.company_name, render: (o) => <span className="font-medium">{o.company_name}<span className="block font-mono text-xs text-muted">{o.ref}</span></span> },
                { key: 'dir', header: 'Sens', value: (o) => o.direction, render: (o) => <DirectionBadge d={o.direction} /> },
                { key: 'amt', header: 'Montant', value: (o) => o.amount, className: 'text-right', render: (o) => <span className="tabular-nums">{formatEuro(o.passage_amount ?? o.amount)}</span> },
                { key: 'st', header: 'Statut', value: (o) => o.status, render: (o) => <OrderStatusBadge o={o} /> },
                ...(canAct ? [{ key: 'a', header: '', render: (o: ConvoyOrder) => (o.status === 'a_planifier' || o.status === 'planifie') &&
                  <Button size="sm" onClick={(e) => { e.stopPropagation(); setPassage(o); }}>Passage</Button> }] : []),
              ]} />
            </Card>)}
          {tab === 'plages' && <SlotsTab convoy={id} slots={d.slots} canAct={canAct} reload={q.reload} />}
          {tab === 'depots' && <DepositsList deposits={d.deposits} canReschedule={canAct} reload={q.reload} />}
          {tab === 'bulletin' && <Bulletin name={d.company?.name ?? ''} code={d.company?.code ?? ''} orders={d.orders} />}
          {open && <OrderDetail o={open} onClose={() => setOpen(null)} footer={canAct && (open.status === 'a_planifier' || open.status === 'planifie') &&
            <Button onClick={() => { setPassage(open); setOpen(null); }}>Passage</Button>} />}
          {passage && <PassageModal o={passage} onClose={() => setPassage(null)} onDone={q.reload} />}
          {deposit && <DepositModal convoy={id} orders={toDeposit} onClose={() => setDeposit(false)} onDone={q.reload} />}
        </>
      );
    }}</AsyncView>
  );
}

function DepositModal({ convoy, orders, onClose, onDone }: { convoy: string; orders: ConvoyOrder[]; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [day, setDay] = useState('');
  const [time, setTime] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const t = totals(orders);
  const at = futureIso(day, time);
  return (
    <Modal open title="Valider la collecte" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!at} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('convoy_deposit_create', { p_convoy: convoy, p_at: at, p_note: note.trim() || null }));
          toast('success', 'Collecte validée : la Préfecture est prévenue du dépôt'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Valider et prévenir la Préfecture</Button></>}>
      <p className="text-sm">{orders.length} passage(s) validé(s) seront regroupés dans un dépôt à la Préfecture.</p>
      <ul className="divide-y divide-border rounded-lg border border-border text-sm">
        <li className="flex justify-between px-3 py-2"><span>Récupéré auprès des entreprises</span><span className="tabular-nums">{formatEuro(t.collect)}</span></li>
        <li className="flex justify-between px-3 py-2"><span>Remis aux entreprises</span><span className="tabular-nums">− {formatEuro(t.give)}</span></li>
        <li className="flex justify-between px-3 py-2 font-semibold"><span>À déposer à la Préfecture</span><span className="tabular-nums">{formatEuro(t.net)}</span></li>
      </ul>
      <DayTimeFields day={day} time={time} onDay={setDay} onTime={setTime} labelDay="Date du dépôt à la Préfecture" labelTime="Heure (Paris)" />
      <TextArea label="Note pour la Préfecture (facultatif)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} placeholder="Véhicule, équipage, remarque…" />
    </Modal>
  );
}

function SlotsTab({ convoy, slots, canAct, reload }: { convoy: string; slots: ConvoySlot[]; canAct: boolean; reload: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ day: '', from: '18:00', to: '20:00', step: '15', weeks: '1', note: '' });
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState<ConvoySlot | null>(null);
  const start = futureIso(v.day, v.from);
  const end = futureIso(v.day, v.to);
  const upcoming = slots.filter((s) => new Date(s.ends_at).getTime() > Date.now());
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr),360px]">
      <Card title="Plages à venir" description="Les entreprises prennent rendez-vous dans ces plages, à l’horaire de leur choix.">
        {upcoming.length === 0 ? <EmptyState title="Aucune plage publiée">Ajoutez des plages pour que les entreprises puissent prendre rendez-vous.</EmptyState> : (
          <ul className="space-y-3">{upcoming.map((s) => (
            <li key={s.id} className={`rounded-lg border border-border p-3 text-sm ${s.cancelled_at ? 'opacity-60' : ''}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium capitalize">{dayLabel(dayKey(new Date(s.starts_at)), { weekday: 'long', day: '2-digit', month: '2-digit' })} · {timeLabel(s.starts_at)} – {timeLabel(s.ends_at)}</span>
                <span className="flex items-center gap-2">{s.cancelled_at ? <Badge>Annulée</Badge> : <Badge tone={s.booked.length >= s.capacity ? 'warning' : 'info'}>{s.booked.length} / {s.capacity} réservé(s)</Badge>}
                  {canAct && !s.cancelled_at && <Button size="sm" variant="ghost" onClick={() => setCancel(s)}>Annuler</Button>}</span>
              </div>
              <p className="text-xs text-muted">Passages de {s.step_minutes} min{s.note && ` · ${s.note}`}{s.cancel_reason && ` · annulée : ${s.cancel_reason}`}</p>
              {s.booked.length > 0 && <ul className="mt-2 space-y-0.5">{s.booked.map((b) => <li key={b.order} className="text-xs"><span className="tabular-nums font-medium">{timeLabel(b.at)}</span> — {b.company_name}{b.place && <span className="text-muted"> · {b.place}</span>}</li>)}</ul>}
            </li>))}</ul>)}
      </Card>
      {canAct && (
        <Card title="Ajouter une plage" icon={<CalendarPlus />}>
          <TextField label="Jour" type="date" required value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <TextField label="De" type="time" required value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />
            <TextField label="À" type="time" required value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <SelectField label="Durée d’un passage" value={v.step} onChange={(e) => setV({ ...v, step: e.target.value })}>
              {[10, 15, 20, 30, 45, 60].map((m) => <option key={m} value={m}>{m} min</option>)}
            </SelectField>
            <SelectField label="Répéter" value={v.weeks} onChange={(e) => setV({ ...v, weeks: e.target.value })}>
              {[1, 2, 3, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{w === 1 ? 'Une seule fois' : `${w} semaines`}</option>)}
            </SelectField>
          </div>
          <TextField label="Note (facultatif)" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} placeholder="Tournée nord, fourgon n°2…" />
          {start && end && end <= start && <p className="text-xs text-danger">L’heure de fin doit suivre l’heure de début.</p>}
          <Button className="mt-2 w-full" loading={busy} disabled={!start || !end || end <= start} onClick={async () => {
            setBusy(true);
            try {
              const n = unwrap(await supabase.rpc('convoy_slot_create', { p_convoy: convoy, p_start: start, p_end: end, p_step: Number(v.step), p_note: v.note.trim() || null, p_weeks: Number(v.weeks) })) as number;
              toast('success', n > 1 ? `${n} plages ajoutées` : 'Plage ajoutée'); await reload();
            } catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
          }}><CalendarPlus /> Ajouter</Button>
        </Card>)}
      {cancel && <ConfirmDialog open title="Annuler la plage" tone="danger" reason="required" confirmLabel="Annuler la plage"
        message={<>{cancel.booked.length > 0 ? `${cancel.booked.length} entreprise(s) ont rendez-vous : elles seront prévenues et devront reprendre rendez-vous.` : 'Aucun rendez-vous pris dans cette plage.'}</>}
        onClose={() => setCancel(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('convoy_slot_cancel', { p_slot: cancel.id, p_reason: r })); toast('success', 'Plage annulée'); await reload(); }} />}
    </div>
  );
}

export function DepositsList({ deposits, canReschedule, onReceive, reload }: { deposits: ConvoyDeposit[]; canReschedule?: boolean; onReceive?: (d: ConvoyDeposit) => void; reload: () => Promise<void> }) {
  const toast = useToast();
  const [resched, setResched] = useState<ConvoyDeposit | null>(null);
  const [v, setV] = useState({ day: '', time: '', reason: '' });
  const at = futureIso(v.day, v.time);
  if (deposits.length === 0) return <EmptyState title="Aucun dépôt">Les dépôts apparaissent ici après « Valider la collecte ».</EmptyState>;
  return (
    <ul className="space-y-3">{deposits.map((x) => (
      <li key={x.id} className="rounded-xl border border-border bg-surface p-4 text-sm shadow-card">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs">{x.ref}</span><Badge tone={DEPOSIT_STATUS[x.status].t}>{DEPOSIT_STATUS[x.status].l}</Badge>
            <span className="font-medium">{x.convoy_name}</span></span>
          <span className="flex gap-2">
            {canReschedule && x.status === 'prevu' && <Button size="sm" variant="secondary" onClick={() => { setResched(x); setV({ day: '', time: '', reason: '' }); }}>Reporter</Button>}
            {onReceive && x.status === 'prevu' && <Button size="sm" onClick={() => onReceive(x)}>Réceptionner</Button>}
          </span>
        </div>
        <p className="mt-1">Dépôt prévu le <strong>{formatDateTime(x.scheduled_at)}</strong> · {x.orders_count} collecte(s) · <strong>{formatEuro(x.net)}</strong> à déposer
          {x.given > 0 && <span className="text-muted"> ({formatEuro(x.collected)} récupérés − {formatEuro(x.given)} remis)</span>}</p>
        {x.note && <p className="text-xs text-muted">Note : {x.note}</p>}
        {x.received_at && <p className="mt-1 text-xs">Réceptionné le {formatDateTime(x.received_at)} par {x.received_by_name} : <strong>{formatEuro(x.received_amount)}</strong>{x.received_note && ` — ${x.received_note}`}</p>}
        <details className="mt-2"><summary className="cursor-pointer text-xs text-primary">Détail des collectes</summary>
          <ul className="mt-1 divide-y divide-border text-xs">{x.orders.map((o) => (
            <li key={o.ref} className="flex flex-wrap justify-between gap-2 py-1"><span>{o.company_name} <span className="font-mono text-muted">{o.ref}</span>{o.observations && <span className="block text-muted">{o.observations}</span>}</span>
              <span className="tabular-nums">{o.direction === 'remettre' ? '− ' : ''}{formatEuro(o.passage_amount)}</span></li>))}</ul></details>
      </li>))}
      {resched && (
        <Modal open title={`Reporter le dépôt ${resched.ref}`} onClose={() => setResched(null)} footer={<>
          <Button variant="secondary" onClick={() => setResched(null)}>Annuler</Button>
          <Button disabled={!at} onClick={async () => {
            try { unwrap(await supabase.rpc('convoy_deposit_reschedule', { p_deposit: resched.id, p_at: at, p_reason: v.reason.trim() || null })); toast('success', 'Dépôt reporté : la Préfecture est prévenue'); setResched(null); await reload(); }
            catch (e) { toast('danger', errorMessage(e)); }
          }}>Reporter</Button></>}>
          <DayTimeFields day={v.day} time={v.time} onDay={(day) => setV({ ...v, day })} onTime={(time) => setV({ ...v, time })} labelDay="Nouvelle date" labelTime="Heure (Paris)" />
          <TextField label="Motif (facultatif)" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} maxLength={300} />
        </Modal>)}
    </ul>
  );
}

/** Bulletin imprimable : ce qu'il reste à récupérer ou à remettre à chaque entreprise. */
function Bulletin({ name, code, orders }: { name: string; code: string; orders: ConvoyOrder[] }) {
  const open = orders.filter((o) => o.status === 'a_planifier' || o.status === 'planifie')
    .sort((a, b) => (a.appointment_at ?? '9').localeCompare(b.appointment_at ?? '9') || a.company_name.localeCompare(b.company_name));
  const t = totals(open);
  return (
    <Card title="Bulletin de collecte" actions={<Button variant="secondary" onClick={() => window.print()}><Printer /> Imprimer / PDF</Button>}>
      {open.length === 0 ? <EmptyState title="Aucune collecte en cours" /> : (
        <div className="print-area overflow-x-auto bg-white p-2 text-ink">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-2 border-b-2 border-primary pb-2">
            <div><p className="text-xs font-semibold uppercase tracking-wider text-muted">Préfecture de police · Finances publiques</p>
              <p className="text-lg font-bold text-primary">Bulletin de collecte — {name}</p><p className="font-mono text-xs">{code}</p></div>
            <p className="text-xs text-muted">Édité le {formatDateTime(new Date().toISOString())}</p>
          </div>
          <table className="w-full text-sm">
            <thead><tr className="border-b border-border text-left text-xs text-muted"><th className="py-1">Entreprise</th><th>Motif</th><th>Rendez-vous</th><th>Sens</th><th className="text-right">Montant</th></tr></thead>
            <tbody>{open.map((o) => (
              <tr key={o.id} className="border-b border-border align-top">
                <td className="py-1.5 font-medium">{o.company_name}<span className="block font-mono text-xs font-normal text-muted">{o.company_code} · {o.ref}</span></td>
                <td className="text-xs">{o.label}</td>
                <td className="text-xs">{o.appointment_at ? <>{formatDateTime(o.appointment_at)}<span className="block text-muted">{o.place}</span></> : <span className="text-amber-700">à prendre</span>}</td>
                <td className="text-xs">{o.direction === 'recuperer' ? 'Récupérer' : 'Remettre'}</td>
                <td className="text-right tabular-nums">{formatEuro(o.amount)}</td>
              </tr>))}</tbody>
            <tfoot className="text-sm">
              <tr><td colSpan={4} className="pt-2 text-right">Total à récupérer</td><td className="pt-2 text-right tabular-nums">{formatEuro(t.collect)}</td></tr>
              <tr><td colSpan={4} className="text-right">Total à remettre</td><td className="text-right tabular-nums">{formatEuro(t.give)}</td></tr>
              <tr className="font-bold"><td colSpan={4} className="text-right">Solde à déposer à la Préfecture</td><td className="text-right tabular-nums">{formatEuro(t.net)}</td></tr>
            </tfoot>
          </table>
        </div>)}
    </Card>
  );
}
