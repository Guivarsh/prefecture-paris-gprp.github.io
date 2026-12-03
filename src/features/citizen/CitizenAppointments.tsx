import { useEffect, useState } from 'react';
import { CalendarCheck, CalendarPlus, Check, Clock, LogIn, LogOut, UserRound, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { TextArea, TextField } from '@/components/ui/Field';
import { ConfirmDialog } from '@/components/ui/Modal';
import { Spinner } from '@/components/ui/Spinner';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import { addDays, dayKey, dayLabel, timeLabel } from '@/features/calendar/dates';
import { HISTORY_LABEL, REQUEST_STATUS, requestWhen, type BookingAgent, type MyRequest } from './api';
import { Heading } from './CitizenPages';

const longDate = (iso: string) => `${dayLabel(dayKey(new Date(iso)))} à ${timeLabel(iso)}`;

export function CitizenAppointmentsPage() {
  const { loading, session, profile, signIn, signOut } = useAuth();
  if (loading || (session && !profile)) return <Spinner />;
  if (!session) return (
    <>
      <Heading title="Prendre rendez-vous" subtitle="Demandez un rendez-vous à un agent de la Préfecture de Police." />
      <div className="max-w-xl rounded-xl border border-border bg-surface p-6 shadow-sm">
        <span className="mb-3 flex h-11 w-11 items-center justify-center rounded-full bg-primary-soft text-primary"><CalendarCheck className="h-5 w-5" /></span>
        <p className="font-semibold">Connexion requise</p>
        <p className="mt-1 text-sm text-muted">Pour demander un rendez-vous et recevoir la réponse, connectez-vous avec votre compte Discord. Aucune validation n’est nécessaire : vous pourrez faire votre demande immédiatement.</p>
        <ol className="mt-4 space-y-1 text-sm">
          <li>1. Choisissez l’agent et un créneau libre.</li>
          <li>2. L’agent accepte, refuse ou vous propose un autre créneau.</li>
          <li>3. Suivez la réponse ici, dans « Mes demandes ».</li>
        </ol>
        <Button className="mt-5 h-11 w-full sm:w-auto" onClick={() => void signIn('/citoyens/rendez-vous')}><LogIn /> Se connecter avec Discord</Button>
      </div>
    </>
  );
  const blocked = profile && ['suspended', 'refused', 'revoked'].includes(profile.status);
  return (
    <>
      <Heading title="Rendez-vous" subtitle="Vos demandes de rendez-vous auprès de la Préfecture de Police." />
      <div className="mb-5 flex flex-wrap items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm">
        <UserRound className="h-4 w-4 text-muted" /><span className="min-w-0 flex-1 truncate">Connecté : <strong>{profile?.discord_username ?? 'Compte Discord'}</strong></span>
        <Button size="sm" variant="ghost" onClick={() => void signOut()}><LogOut /> Se déconnecter</Button>
      </div>
      {blocked ? <Alert tone="danger">Votre compte ne permet pas de demander un rendez-vous.</Alert> : <Requests />}
    </>
  );
}

function Requests() {
  const toast = useToast();
  const q = useQuery(async () => unwrap(await supabase.rpc('citizen_my_appointments')) as MyRequest[], []);
  const [creating, setCreating] = useState(false);
  const [cancel, setCancel] = useState<MyRequest | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const respond = async (r: MyRequest, accept: boolean) => {
    setBusy(r.id);
    try { unwrap(await supabase.rpc('citizen_appointment_respond', { p_id: r.id, p_accept: accept })); toast('success', accept ? 'Rendez-vous confirmé' : 'Créneau décliné'); await q.reload(); }
    catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(null); }
  };
  return (
    <div className="space-y-6">
      {creating
        ? <NewRequest onCancel={() => setCreating(false)} onDone={async () => { setCreating(false); await q.reload(); }} />
        : <Button onClick={() => setCreating(true)}><CalendarPlus /> Nouvelle demande de rendez-vous</Button>}
      <section>
        <h2 className="mb-3 text-lg font-semibold">Mes demandes</h2>
        <AsyncView state={q}>{(items) => items.length === 0 ? <EmptyState title="Aucune demande">Vos demandes et les réponses des agents apparaîtront ici.</EmptyState> : (
          <ul className="space-y-3">{items.map((r) => {
            const s = REQUEST_STATUS[r.status];
            return (
              <li key={r.id} className={`rounded-xl border bg-surface p-4 shadow-sm ${r.status === 'contre_proposition' ? 'border-primary' : 'border-border'}`}>
                <div className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge tone={s.tone}>{s.label}</Badge><span className="font-mono text-muted">{r.ref}</span>
                </div>
                <p className="mt-2 font-semibold">{longDate(requestWhen(r))}</p>
                <p className="text-sm text-muted">{r.agent_name}{r.service ? ` · ${r.service}` : ''} · {r.duration_minutes} min</p>
                <p className="mt-1 text-sm">{r.reason}</p>
                {r.status === 'contre_proposition' && r.proposed_start && (
                  <div className="mt-3 rounded-lg bg-primary-soft/60 p-3 text-sm">
                    <p>Votre créneau du {longDate(r.requested_start)} n’est pas possible. L’agent vous propose le <strong>{longDate(r.proposed_start)}</strong>.</p>
                    {r.agent_note && <p className="mt-1 italic">« {r.agent_note} »</p>}
                    <div className="mt-3 flex flex-wrap gap-2">
                      <Button size="sm" loading={busy === r.id} onClick={() => void respond(r, true)}><Check /> Accepter ce créneau</Button>
                      <Button size="sm" variant="secondary" disabled={busy === r.id} onClick={() => void respond(r, false)}><X /> Décliner</Button>
                    </div>
                  </div>)}
                {r.status !== 'contre_proposition' && r.agent_note && <p className="mt-2 rounded-lg bg-surface-2 px-3 py-2 text-sm italic">« {r.agent_note} »</p>}
                <details className="mt-2 text-xs text-muted">
                  <summary className="cursor-pointer">Historique</summary>
                  <ul className="mt-1 space-y-0.5">{r.history.map((h, i) => <li key={i}>{formatDateTime(h.at)} — {HISTORY_LABEL[h.action] ?? h.action}{h.note ? ` (${h.note})` : ''}</li>)}</ul>
                </details>
                {['en_attente', 'contre_proposition', 'accepte'].includes(r.status) && (
                  <Button size="sm" variant="ghost" className="mt-2 text-danger" onClick={() => setCancel(r)}>Annuler la demande</Button>)}
              </li>);
          })}</ul>)}</AsyncView>
      </section>
      <ConfirmDialog open={!!cancel} title="Annuler la demande" tone="danger" reason="optional" confirmLabel="Annuler la demande"
        message={cancel && <>Demande {cancel.ref} du {longDate(requestWhen(cancel))}. L’agent sera prévenu.</>}
        onClose={() => setCancel(null)}
        onConfirm={async (reason) => { unwrap(await supabase.rpc('citizen_appointment_cancel', { p_id: cancel!.id, p_reason: reason || null })); toast('success', 'Demande annulée'); await q.reload(); }} />
    </div>
  );
}

function NewRequest({ onCancel, onDone }: { onCancel: () => void; onDone: () => Promise<void> }) {
  const { profile } = useAuth();
  const toast = useToast();
  const agents = useQuery(async () => unwrap(await supabase.rpc('citizen_booking_agents')) as BookingAgent[], []);
  const [agent, setAgent] = useState<BookingAgent | null>(null);
  const today = dayKey(new Date());
  const days = Array.from({ length: 14 }, (_, i) => addDays(today, i));
  const [day, setDay] = useState(today);
  const [slot, setSlot] = useState<string | null>(null);
  const [first, setFirst] = useState(profile?.first_name ?? '');
  const [last, setLast] = useState(profile?.last_name ?? '');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const slots = useQuery(async () => (agent ? unwrap(await supabase.rpc('citizen_free_slots', { p_agent: agent.id, p_day: day })) as { starts_at: string }[] : []), [agent?.id, day]);
  useEffect(() => setSlot(null), [agent?.id, day]);
  const ready = agent && slot && first.trim() && last.trim() && reason.trim().length >= 3;

  return (
    <div className="space-y-5 rounded-xl border border-border bg-surface p-4 shadow-sm sm:p-6">
      <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-semibold">Nouvelle demande</h2><Button size="sm" variant="ghost" onClick={onCancel}>Fermer</Button></div>
      <section>
        <p className="field-label mb-2">1. Agent</p>
        <AsyncView state={agents}>{(list) => list.length === 0 ? <Alert tone="info">Aucun agent ne reçoit de demandes pour le moment. Réessayez plus tard.</Alert> : (
          <div className="grid gap-2 sm:grid-cols-2">{list.map((a) => (
            <button key={a.id} type="button" aria-pressed={agent?.id === a.id} onClick={() => setAgent(a)}
              className={`rounded-lg border p-3 text-left text-sm ${agent?.id === a.id ? 'border-primary bg-primary-soft/60' : 'border-border hover:bg-surface-2'}`}>
              <span className="block font-semibold">{a.name}</span>
              <span className="block text-xs text-muted">{[a.grade, a.position, a.service].filter(Boolean).join(' · ') || 'Préfecture de Police'}</span>
              {a.note && <span className="mt-1 block text-xs italic">{a.note}</span>}
            </button>))}</div>)}</AsyncView>
      </section>
      {agent && <section>
        <p className="field-label mb-2">2. Jour et créneau <span className="font-normal text-muted">(rendez-vous de {agent.slot_minutes} min, heure de Paris)</span></p>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-2">{days.map((d) => (
          <button key={d} type="button" aria-pressed={day === d} onClick={() => setDay(d)}
            className={`flex w-14 shrink-0 flex-col items-center rounded-lg border py-1.5 text-xs ${day === d ? 'border-primary bg-primary text-primary-ink' : 'border-border hover:bg-surface-2'}`}>
            <span className="capitalize">{dayLabel(d, { weekday: 'short' }).replace('.', '')}</span>
            <span className="text-base font-semibold">{d.slice(8)}</span>
            <span>{dayLabel(d, { month: 'short' }).replace('.', '')}</span>
          </button>))}</div>
        <AsyncView state={slots}>{(list) => list.length === 0 ? <p className="py-3 text-sm text-muted">Aucun créneau libre ce jour-là.</p> : (
          <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-8">{list.map((s) => (
            <button key={s.starts_at} type="button" aria-pressed={slot === s.starts_at} onClick={() => setSlot(s.starts_at)}
              className={`rounded-lg border py-2 text-sm ${slot === s.starts_at ? 'border-primary bg-primary text-primary-ink' : 'border-border hover:bg-surface-2'}`}>{timeLabel(s.starts_at)}</button>))}</div>)}</AsyncView>
      </section>}
      {agent && slot && <section className="space-y-3">
        <p className="field-label">3. Vos informations</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <TextField label="Prénom (RP)" required maxLength={80} value={first} onChange={(e) => setFirst(e.target.value)} />
          <TextField label="Nom (RP)" required maxLength={80} value={last} onChange={(e) => setLast(e.target.value)} />
        </div>
        <TextArea label="Motif du rendez-vous" required rows={3} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        <p className="flex items-center gap-2 rounded-lg bg-surface-2 px-3 py-2 text-sm"><Clock className="h-4 w-4 text-muted" /> {longDate(slot)} avec {agent.name}</p>
        <Button loading={busy} disabled={!ready} onClick={async () => {
          setBusy(true);
          try {
            unwrap(await supabase.rpc('citizen_appointment_request', { p_agent: agent.id, p_start: slot, p_last_name: last, p_first_name: first, p_reason: reason }));
            toast('success', 'Demande envoyée : l’agent va vous répondre');
            await onDone();
          } catch (e) { toast('danger', errorMessage(e)); setBusy(false); await slots.reload(); }
        }}><CalendarCheck /> Envoyer la demande</Button>
      </section>}
    </div>
  );
}
