import { useState } from 'react';
import { CalendarPlus, Truck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { AsyncView } from '@/components/ui/AsyncView';
import { Card } from '@/components/ui/Card';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { SelectField, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime, formatEuro } from '@/lib/format';
import { dayKey, dayLabel, timeLabel } from '@/features/calendar/dates';
import { listAvailability, listOrders, type ConvoyAvailability, type ConvoyOrder } from './api';
import { DirectionBadge, futureIso, OrderDetail, OrderStatusBadge } from './components';

/** Onglet « Collecte de fonds » de l'espace entreprise : disponibilités et rendez-vous fixés par le convoyeur. */
export function CompanyCollectTab({ companyId, canBook }: { companyId: string; canBook: boolean }) {
  const toast = useToast();
  const q = useQuery(async () => {
    const [orders, slots] = await Promise.all([listOrders(null, companyId), listAvailability(companyId)]);
    return { orders, slots };
  }, [companyId]);
  const [unbook, setUnbook] = useState<ConvoyOrder | null>(null);
  const [open, setOpen] = useState<ConvoyOrder | null>(null);
  return (
    <AsyncView state={q}>{({ orders, slots }) => {
      const todo = orders.filter((o) => o.status === 'a_planifier');
      const upcoming = slots.filter((s) => !s.cancelled_at && new Date(s.ends_at).getTime() > Date.now());
      const lastPlace = slots[slots.length - 1]?.place ?? orders.find((o) => o.place)?.place ?? '';
      return (
        <div className="space-y-4">
          {todo.length > 0 && canBook && (upcoming.length === 0
            ? <Alert tone="warning" title="Disponibilités à indiquer">
                Le convoyeur de fonds doit passer pour {todo.length > 1 ? `${todo.length} collectes` : 'une collecte'}. Indiquez vos disponibilités et le lieu du passage : il fixera l’heure du rendez-vous et vous serez prévenu.</Alert>
            : <Alert tone="info" title="En attente du convoyeur">Vos disponibilités sont publiées : le convoyeur va fixer l’heure du passage. Vous serez notifié.</Alert>)}
          {orders.length === 0 ? <EmptyState title="Aucune collecte" icon={<Truck />}>Quand un bulletin d’imposition est émis, le convoyeur de fonds vient le récupérer : la collecte apparaîtra ici.</EmptyState> : (
            <ul className="space-y-3">{orders.map((o) => (
              <li key={o.id} className="rounded-xl border border-border bg-surface p-4 text-sm shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button type="button" className="text-left" onClick={() => setOpen(o)}>
                    <span className="font-mono text-xs text-muted">{o.ref}</span>
                    <span className="block font-medium">{o.label}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2"><strong className="text-base">{formatEuro(o.passage_amount ?? o.amount)}</strong> <DirectionBadge d={o.direction} /> <OrderStatusBadge o={o} /></span>
                  </button>
                  {canBook && o.status === 'planifie' && <Button size="sm" variant="ghost" onClick={() => setUnbook(o)}>Annuler le rendez-vous</Button>}
                </div>
                <p className="mt-2 text-xs text-muted">Convoyeur : {o.convoy_name}
                  {o.appointment_at && <> · passage prévu le <strong className="text-ink">{formatDateTime(o.appointment_at)}</strong>{o.place && ` — ${o.place}`}</>}
                  {o.status === 'a_planifier' && <> · <span className="text-ink">{o.has_availability ? 'heure à fixer par le convoyeur' : 'en attente de vos disponibilités'}</span></>}
                  {o.passage_at && <> · passage le {formatDateTime(o.passage_at)}</>}</p>
                {o.appointment_note && o.status === 'planifie' && <p className="mt-1 text-xs">Précisions du convoyeur : {o.appointment_note}</p>}
                {o.observations && <p className="mt-1 text-xs">Observations du convoyeur : {o.observations}</p>}
                {o.cancel_reason && <p className="mt-1 text-xs text-muted">Annulée : {o.cancel_reason}</p>}
              </li>))}</ul>)}
          {(canBook || upcoming.length > 0) && <Availability companyId={companyId} slots={upcoming} canEdit={canBook} defaultPlace={lastPlace} reload={q.reload} />}
          {open && <OrderDetail o={open} onClose={() => setOpen(null)} />}
          {unbook && <ConfirmDialog open title="Annuler le rendez-vous" reason="optional" confirmLabel="Annuler le rendez-vous" tone="danger"
            message="Le convoyeur est prévenu et fixera un nouvel horaire dans vos disponibilités."
            onClose={() => setUnbook(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('convoy_unbook', { p_order: unbook.id, p_reason: r.trim() || null })); toast('success', 'Rendez-vous annulé'); await q.reload(); }} />}
        </div>
      );
    }}</AsyncView>
  );
}

function Availability({ companyId, slots, canEdit, defaultPlace, reload }: { companyId: string; slots: ConvoyAvailability[]; canEdit: boolean; defaultPlace: string; reload: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ day: '', from: '18:00', to: '20:00', weeks: '1', place: defaultPlace, note: '' });
  const [busy, setBusy] = useState(false);
  const [cancel, setCancel] = useState<ConvoyAvailability | null>(null);
  const start = futureIso(v.day, v.from);
  let end = futureIso(v.day, v.to);
  // Un créneau qui se termine « avant » son début passe minuit.
  if (start && end && end <= start) end = new Date(new Date(end).getTime() + 86_400_000).toISOString();
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr),360px]">
      <Card title="Mes disponibilités" description="Le convoyeur de fonds fixe l’heure de son passage dans l’un de ces créneaux, au lieu indiqué.">
        {slots.length === 0 ? <EmptyState title="Aucune disponibilité">Ajoutez les créneaux où quelqu’un peut recevoir le convoyeur.</EmptyState> : (
          <ul className="space-y-3">{slots.map((s) => (
            <li key={s.id} className="rounded-lg border border-border p-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium capitalize">{dayLabel(dayKey(new Date(s.starts_at)), { weekday: 'long', day: '2-digit', month: '2-digit' })} · {timeLabel(s.starts_at)} – {timeLabel(s.ends_at)}</span>
                <span className="flex items-center gap-2">{s.booked.length > 0 ? <Badge tone="info">{s.booked.length} passage(s) fixé(s)</Badge> : <Badge>Libre</Badge>}
                  {canEdit && <Button size="sm" variant="ghost" onClick={() => setCancel(s)}>Retirer</Button>}</span>
              </div>
              <p className="text-xs text-muted">{s.place}{s.note && ` · ${s.note}`}</p>
              {s.booked.length > 0 && <ul className="mt-2 space-y-0.5">{s.booked.map((b) => <li key={b.order} className="text-xs"><span className="tabular-nums font-medium">{timeLabel(b.at)}</span> — {b.convoy_name} <span className="font-mono text-muted">{b.ref}</span></li>)}</ul>}
            </li>))}</ul>)}
      </Card>
      {canEdit && (
        <Card title="Ajouter une disponibilité" icon={<CalendarPlus />}>
          <TextField label="Jour" type="date" required value={v.day} onChange={(e) => setV({ ...v, day: e.target.value })} />
          <div className="grid grid-cols-2 gap-3">
            <TextField label="De" type="time" required value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} step={300} />
            <TextField label="À" type="time" required value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} step={300} />
          </div>
          <TextField label="Lieu du passage" required value={v.place} onChange={(e) => setV({ ...v, place: e.target.value })} maxLength={200} placeholder="Adresse ou repère de l’entreprise" />
          <SelectField label="Répéter" value={v.weeks} onChange={(e) => setV({ ...v, weeks: e.target.value })}>
            {[1, 2, 3, 4, 6, 8, 12].map((w) => <option key={w} value={w}>{w === 1 ? 'Une seule fois' : `Chaque semaine pendant ${w} semaines`}</option>)}
          </SelectField>
          <TextField label="Précisions (facultatif)" value={v.note} onChange={(e) => setV({ ...v, note: e.target.value })} maxLength={300} placeholder="Interlocuteur, accès, sonner à l’atelier…" />
          <Button className="mt-2 w-full" loading={busy} disabled={!start || !end || v.place.trim().length < 2} onClick={async () => {
            setBusy(true);
            try {
              const n = unwrap(await supabase.rpc('convoy_availability_add', { p_company: companyId, p_start: start, p_end: end, p_place: v.place.trim(), p_note: v.note.trim() || null, p_weeks: Number(v.weeks) })) as number;
              toast('success', n > 1 ? `${n} disponibilités ajoutées : le convoyeur est prévenu` : 'Disponibilité ajoutée : le convoyeur est prévenu'); await reload();
            } catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
          }}><CalendarPlus /> Ajouter</Button>
        </Card>)}
      {cancel && <ConfirmDialog open title="Retirer la disponibilité" tone="danger" reason="required" confirmLabel="Retirer"
        message={cancel.booked.length > 0 ? `${cancel.booked.length} passage(s) sont fixés dans ce créneau : ils seront annulés et le convoyeur prévenu.` : 'Aucun passage n’est fixé dans ce créneau.'}
        onClose={() => setCancel(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('convoy_availability_cancel', { p_id: cancel.id, p_reason: r })); toast('success', 'Disponibilité retirée'); await reload(); }} />}
    </div>
  );
}
