import { useMemo, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { Alert, Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime, formatEuro } from '@/lib/format';
import { dayKey, dayLabel, timeLabel } from '@/features/calendar/dates';
import { DIRECTION, ORDER_STATUS, parisIso, type ConvoyOrder } from './api';

export function OrderStatusBadge({ o }: { o: ConvoyOrder }) {
  const s = ORDER_STATUS[o.status];
  return <span className="flex flex-wrap gap-1"><Badge tone={s.t}>{s.l}</Badge>
    {o.status === 'effectue' && (o.deposit_ref
      ? <Badge tone={o.deposit_status === 'prevu' ? 'warning' : 'success'}>{o.deposit_status === 'prevu' ? `Dépôt ${o.deposit_ref} prévu` : `Déposé (${o.deposit_ref})`}</Badge>
      : <Badge tone="warning">À déposer</Badge>)}</span>;
}

export function DirectionBadge({ d }: { d: ConvoyOrder['direction'] }) {
  return <Badge tone={d === 'recuperer' ? 'info' : 'success'}>{DIRECTION[d]}</Badge>;
}

/** Détail d'un ordre et son historique. */
export function OrderDetail({ o, onClose, footer }: { o: ConvoyOrder; onClose: () => void; footer?: React.ReactNode }) {
  return (
    <Modal open title={`Collecte ${o.ref}`} onClose={onClose} footer={<>{footer}<Button variant="secondary" onClick={onClose}>Fermer</Button></>}>
      <dl className="grid grid-cols-[auto,1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted">Entreprise</dt><dd>{o.company_name} <span className="font-mono text-xs text-muted">{o.company_code}</span></dd>
        <dt className="text-muted">Convoyeur</dt><dd>{o.convoy_name}</dd>
        <dt className="text-muted">Motif</dt><dd>{o.label}</dd>
        <dt className="text-muted">Montant</dt><dd className="flex items-center gap-2"><strong>{formatEuro(o.amount)}</strong> <DirectionBadge d={o.direction} /></dd>
        <dt className="text-muted">Statut</dt><dd><OrderStatusBadge o={o} /></dd>
        {o.appointment_at && <><dt className="text-muted">Rendez-vous</dt><dd>{formatDateTime(o.appointment_at)}{o.place && ` — ${o.place}`}{o.appointment_note && <span className="block text-xs text-muted">{o.appointment_note}</span>}</dd></>}
        {o.passage_at && <><dt className="text-muted">Passage</dt><dd>{formatDateTime(o.passage_at)} — {formatEuro(o.passage_amount)}{o.passage_by_name && ` · ${o.passage_by_name}`}</dd></>}
        {o.observations && <><dt className="text-muted">Observations</dt><dd className="whitespace-pre-wrap">{o.observations}</dd></>}
        {o.cancel_reason && <><dt className="text-muted">Annulation</dt><dd>{o.cancel_reason}</dd></>}
      </dl>
      <h3 className="mt-4 text-sm font-semibold">Historique</h3>
      <ul className="mt-1 border-l-2 border-border pl-3 text-xs text-muted">
        {o.events.map((e, i) => <li key={i} className="py-0.5">{formatDateTime(e.at)} — <span className="text-ink">{e.action}</span>{e.note && ` : ${e.note}`}{e.by && ` · ${e.by}`}</li>)}
      </ul>
    </Modal>
  );
}

/** Prise (ou déplacement) d'un rendez-vous dans les plages du convoyeur. */
export function BookModal({ o, lastPlace, onClose, onDone }: { o: ConvoyOrder; lastPlace?: string | null; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.rpc('convoy_available_times', { p_order: o.id })) as { slot: string; at: string; note: string | null }[], [o.id]);
  const days = useMemo(() => {
    const m = new Map<string, { slot: string; at: string; note: string | null }[]>();
    for (const t of q.data ?? []) { const k = dayKey(new Date(t.at)); m.set(k, [...(m.get(k) ?? []), t]); }
    return [...m.entries()];
  }, [q.data]);
  const [day, setDay] = useState('');
  const [pick, setPick] = useState<{ slot: string; at: string } | null>(null);
  const [place, setPlace] = useState(o.place ?? lastPlace ?? '');
  const [note, setNote] = useState(o.appointment_note ?? '');
  const [busy, setBusy] = useState(false);
  const curDay = day || days[0]?.[0] || '';
  const times = days.find(([k]) => k === curDay)?.[1] ?? [];
  return (
    <Modal open title={o.status === 'planifie' ? 'Déplacer le rendez-vous' : 'Prendre rendez-vous'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!pick || place.trim().length < 2} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('convoy_book', { p_order: o.id, p_slot: pick!.slot, p_at: pick!.at, p_place: place.trim(), p_note: note.trim() || null }));
          toast('success', 'Rendez-vous enregistré : le convoyeur est prévenu'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); void q.reload(); }
      }}>Confirmer le rendez-vous</Button></>}>
      <p className="text-sm">{o.label} — <strong>{formatEuro(o.amount)}</strong> {o.direction === 'recuperer' ? 'à remettre au convoyeur' : 'que le convoyeur vous remettra'}.</p>
      {q.loading ? <p className="text-sm text-muted">Chargement des horaires…</p> : days.length === 0 ? (
        <Alert tone="warning" title="Aucun horaire disponible">Le convoyeur n’a pas encore publié de plages horaires, ou elles sont toutes réservées. Vous serez notifié dès qu’il en ajoute ; réessayez plus tard.</Alert>
      ) : (<>
        <SelectField label="Jour" value={curDay} onChange={(e) => { setDay(e.target.value); setPick(null); }}>
          {days.map(([k, list]) => <option key={k} value={k}>{dayLabel(k, { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' })} — {list.length} horaire(s)</option>)}
        </SelectField>
        <fieldset>
          <legend className="field-label">Heure</legend>
          <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
            {times.map((t) => (
              <button key={t.at} type="button" onClick={() => setPick(t)}
                className={`rounded-md border px-2 py-1.5 text-sm tabular-nums ${pick?.at === t.at ? 'border-primary bg-primary text-white' : 'border-border hover:border-primary'}`}>{timeLabel(t.at)}</button>))}
          </div>
          {times[0]?.note && <p className="mt-1 text-xs text-muted">{times[0].note}</p>}
        </fieldset>
      </>)}
      <TextField label="Lieu du passage" required value={place} onChange={(e) => setPlace(e.target.value)} maxLength={200} placeholder="Adresse ou repère de l’entreprise" />
      <TextArea label="Précisions (facultatif)" rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Interlocuteur, accès…" />
    </Modal>
  );
}

/** Validation (ou non) du passage par le convoyeur. */
export function PassageModal({ o, onClose, onDone }: { o: ConvoyOrder; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [done, setDone] = useState(true);
  const [amount, setAmount] = useState(String(o.amount));
  const [obs, setObs] = useState('');
  const [busy, setBusy] = useState(false);
  const n = Number(amount);
  const differs = done && Number.isInteger(n) && n !== o.amount;
  const valid = done ? Number.isInteger(n) && n > 0 && (!differs || obs.trim().length > 0) : obs.trim().length > 0;
  return (
    <Modal open title={`Passage chez ${o.company_name}`} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!valid} variant={done ? 'primary' : 'danger'} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('convoy_passage', { p_order: o.id, p_done: done, p_amount: done ? n : null, p_observations: obs.trim() || null }));
          toast('success', done ? 'Passage validé' : 'Passage non effectué : l’entreprise doit reprendre rendez-vous'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>{done ? 'Valider le passage' : 'Enregistrer'}</Button></>}>
      <p className="text-sm">{o.ref} · {o.label} — <strong>{formatEuro(o.amount)}</strong> {DIRECTION[o.direction].toLowerCase()}
        {o.appointment_at && <span className="block text-xs text-muted">Rendez-vous du {formatDateTime(o.appointment_at)}{o.place && ` — ${o.place}`}</span>}</p>
      <div className="grid grid-cols-2 gap-2">
        {([[true, 'Passage effectué'], [false, 'Passage non effectué']] as const).map(([v, l]) => (
          <label key={l} className={`flex cursor-pointer items-center gap-2 rounded-lg border p-3 text-sm ${done === v ? 'border-primary bg-primary-soft font-medium' : 'border-border'}`}>
            <input type="radio" name="done" checked={done === v} onChange={() => setDone(v)} /> {l}
          </label>))}
      </div>
      {done && <TextField label={o.direction === 'recuperer' ? 'Montant récupéré (€)' : 'Montant remis (€)'} required inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value)}
        error={differs ? `Différent du montant attendu (${formatEuro(o.amount)}) : expliquez-le dans les observations` : null} />}
      <TextArea label={done ? 'Observations (facultatif)' : 'Motif (obligatoire)'} required={!done || differs} rows={3} value={obs} onChange={(e) => setObs(e.target.value)} maxLength={1000}
        placeholder={done ? 'Billets abîmés, reçu remis, remarque…' : 'Entreprise fermée, personne sur place, refus de paiement…'} />
    </Modal>
  );
}

/** Saisie « jour + heure » de Paris. */
export function DayTimeFields({ day, time, onDay, onTime, labelDay = 'Date', labelTime = 'Heure' }: { day: string; time: string; onDay: (v: string) => void; onTime: (v: string) => void; labelDay?: string; labelTime?: string }) {
  return (
    <div className="grid grid-cols-2 gap-3">
      <TextField label={labelDay} type="date" required value={day} onChange={(e) => onDay(e.target.value)} />
      <TextField label={labelTime} type="time" required value={time} onChange={(e) => onTime(e.target.value)} step={300} />
    </div>
  );
}

export const futureIso = (day: string, time: string) => (day && /^\d{2}:\d{2}$/.test(time) ? parisIso(day, time) : null);
