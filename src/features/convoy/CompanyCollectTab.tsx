import { useState } from 'react';
import { CalendarClock, Truck } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { formatDateTime, formatEuro } from '@/lib/format';
import { listOrders, type ConvoyOrder } from './api';
import { BookModal, DirectionBadge, OrderDetail, OrderStatusBadge } from './components';

/** Onglet « Collecte de fonds » de l'espace entreprise : rendez-vous avec le convoyeur. */
export function CompanyCollectTab({ companyId, canBook }: { companyId: string; canBook: boolean }) {
  const toast = useToast();
  const q = useQuery(() => listOrders(null, companyId), [companyId]);
  const [book, setBook] = useState<ConvoyOrder | null>(null);
  const [unbook, setUnbook] = useState<ConvoyOrder | null>(null);
  const [open, setOpen] = useState<ConvoyOrder | null>(null);
  return (
    <AsyncView state={q}>{(orders) => {
      const todo = orders.filter((o) => o.status === 'a_planifier');
      const lastPlace = orders.find((o) => o.place)?.place;
      return (
        <div className="space-y-4">
          {todo.length > 0 && canBook && <Alert tone="warning" title="Rendez-vous à prendre">
            Le convoyeur de fonds doit passer pour {todo.length > 1 ? `${todo.length} collectes` : 'une collecte'}. Choisissez un horaire dans ses plages ; il sera prévenu.</Alert>}
          {orders.length === 0 ? <EmptyState title="Aucune collecte" icon={<Truck />}>Quand un bulletin d’imposition est émis, le convoyeur de fonds vient le récupérer : la collecte apparaîtra ici.</EmptyState> : (
            <ul className="space-y-3">{orders.map((o) => (
              <li key={o.id} className="rounded-xl border border-border bg-surface p-4 text-sm shadow-card">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <button type="button" className="text-left" onClick={() => setOpen(o)}>
                    <span className="font-mono text-xs text-muted">{o.ref}</span>
                    <span className="block font-medium">{o.label}</span>
                    <span className="mt-1 flex flex-wrap items-center gap-2"><strong className="text-base">{formatEuro(o.passage_amount ?? o.amount)}</strong> <DirectionBadge d={o.direction} /> <OrderStatusBadge o={o} /></span>
                  </button>
                  {canBook && (o.status === 'a_planifier' || o.status === 'planifie') && <span className="flex flex-wrap gap-2">
                    <Button size="sm" variant={o.status === 'planifie' ? 'secondary' : 'primary'} onClick={() => setBook(o)}><CalendarClock /> {o.status === 'planifie' ? 'Déplacer' : 'Prendre rendez-vous'}</Button>
                    {o.status === 'planifie' && <Button size="sm" variant="ghost" onClick={() => setUnbook(o)}>Annuler le rendez-vous</Button>}</span>}
                </div>
                <p className="mt-2 text-xs text-muted">Convoyeur : {o.convoy_name}
                  {o.appointment_at && <> · rendez-vous le <strong className="text-ink">{formatDateTime(o.appointment_at)}</strong>{o.place && ` — ${o.place}`}</>}
                  {o.passage_at && <> · passage le {formatDateTime(o.passage_at)}</>}</p>
                {o.observations && <p className="mt-1 text-xs">Observations du convoyeur : {o.observations}</p>}
                {o.cancel_reason && <p className="mt-1 text-xs text-muted">Annulée : {o.cancel_reason}</p>}
              </li>))}</ul>)}
          {book && <BookModal o={book} lastPlace={lastPlace} onClose={() => setBook(null)} onDone={q.reload} />}
          {open && <OrderDetail o={open} onClose={() => setOpen(null)} />}
          {unbook && <ConfirmDialog open title="Annuler le rendez-vous" message="Le convoyeur est prévenu. Vous devrez reprendre rendez-vous." confirmLabel="Annuler le rendez-vous" tone="danger"
            onClose={() => setUnbook(null)} onConfirm={async () => { unwrap(await supabase.rpc('convoy_unbook', { p_order: unbook.id })); toast('success', 'Rendez-vous annulé'); await q.reload(); }} />}
        </div>
      );
    }}</AsyncView>
  );
}
