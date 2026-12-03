import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { CalendarOff, Clock, Globe, Plus, Save, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { PageHeader, Card } from '@/components/ui/Card';
import { AsyncView } from '@/components/ui/AsyncView';
import { Alert, Badge, EmptyState } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { AvailabilityException, AvailabilitySettings, AvailabilitySlot } from '@/types/db';
import { WEEKDAYS, dayKey, parisInstant } from './dates';
import type { DirectoryAgent } from './AppointmentModals';

interface Range { start: string; end: string }
const KIND: Record<AvailabilityException['kind'], string> = { indisponible: 'Indisponibilité', conge: 'Congé', fermeture: 'Fermeture' };

/** Chaque employé définit ses plages de rendez-vous ; les détenteurs de
 *  calendar.override peuvent gérer celles des autres et les fermetures. */
export function AvailabilityPage() {
  const { profile, can } = useAuth();
  const override = can({ all: ['calendar.override'] });
  const me = useQuery(async () => {
    const [a, d] = await Promise.all([
      supabase.from('agents').select('id').eq('discord_id', profile?.discord_id ?? '').maybeSingle(),
      supabase.rpc('agent_directory'),
    ]);
    return { self: (unwrap(a) as { id: string } | null)?.id ?? null, agents: unwrap(d) as DirectoryAgent[] };
  }, [profile?.discord_id]);
  const [agent, setAgent] = useState<string>('');
  useEffect(() => { if (!agent && me.data?.self) setAgent(me.data.self); }, [me.data, agent]);

  return (
    <>
      <PageHeader eyebrow="Calendrier" title="Disponibilités" subtitle="Plages pendant lesquelles des rendez-vous peuvent être pris, indisponibilités et congés." />
      <AsyncView state={me}>{({ self, agents }) => !self && !override ? (
        <Alert tone="info">Aucune fiche agent n’est associée à votre compte : les Ressources humaines doivent l’enregistrer.</Alert>
      ) : (<>
        {override && <div className="mb-6 max-w-sm"><SelectField label="Agent" value={agent} onChange={(e) => setAgent(e.target.value)}>
          <option value="">— Choisir —</option>{agents.filter((a) => a.active).map((a) => <option key={a.id} value={a.id}>{a.full_name}{a.id === self ? ' (moi)' : ''}</option>)}
        </SelectField></div>}
        {agent && <AgentAvailability key={agent} agentId={agent} />}
        {override && <div className="mt-6"><Exceptions agentId={null} title="Fermetures de la Préfecture" /></div>}
      </>)}</AsyncView>
    </>
  );
}

function AgentAvailability({ agentId }: { agentId: string }) {
  const toast = useToast();
  const q = useQuery(async () => {
    const [s, sl] = await Promise.all([
      supabase.from('availability_settings').select('*').eq('agent_id', agentId).maybeSingle(),
      supabase.from('availability_slots').select('*').eq('agent_id', agentId).order('start_time'),
    ]);
    return { settings: unwrap(s) as AvailabilitySettings | null, slots: unwrap(sl) as AvailabilitySlot[] };
  }, [agentId]);
  const [week, setWeek] = useState<Range[][]>(Array.from({ length: 7 }, () => []));
  const [accepting, setAccepting] = useState(true);
  const [step, setStep] = useState('30');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!q.data) return;
    setWeek(Array.from({ length: 7 }, (_, i) => q.data!.slots.filter((s) => s.weekday === i + 1).map((s) => ({ start: s.start_time.slice(0, 5), end: s.end_time.slice(0, 5) }))));
    setAccepting(q.data.settings?.accepting ?? true); setStep(String(q.data.settings?.slot_minutes ?? 30)); setNote(q.data.settings?.note ?? '');
  }, [q.data]);
  const invalid = week.some((r) => r.some((x) => !x.start || !x.end || x.start === x.end)) || !(Number(step) >= 5 && Number(step) <= 480);

  return (
    <div className="grid gap-6 xl:grid-cols-[1.3fr_1fr]">
      <Card title="Semaine type" description="Plusieurs plages possibles par jour. Une plage qui se termine après minuit se poursuit le lendemain." icon={<Clock />}
        actions={<Button size="sm" loading={busy} disabled={invalid} onClick={async () => {
          setBusy(true);
          try {
            unwrap(await supabase.rpc('availability_save', { p_agent: agentId, p_accepting: accepting, p_slot_minutes: Number(step), p_note: note,
              p_slots: week.flatMap((r, i) => r.map((x) => ({ weekday: i + 1, start: x.start, end: x.end }))) }));
            toast('success', 'Disponibilités enregistrées'); await q.reload();
          } catch (e) { toast('danger', errorMessage(e)); } finally { setBusy(false); }
        }}><Save /> Enregistrer</Button>}>
        <AsyncView state={q}>{() => (
          <div className="space-y-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={accepting} onChange={(e) => setAccepting(e.target.checked)} /> Prise de rendez-vous activée</label>
            {!accepting && <Alert tone="warning">La prise de rendez-vous est temporairement désactivée.</Alert>}
            <div className="divide-y divide-border rounded-lg border border-border">
              {WEEKDAYS.map((w, i) => (
                <div key={w} className="flex flex-wrap items-start gap-3 p-3">
                  <span className="w-24 pt-2 text-sm font-medium">{w}</span>
                  <div className="flex-1 space-y-2">
                    {week[i]!.length === 0 && <p className="pt-2 text-sm text-muted">Indisponible</p>}
                    {week[i]!.map((r, j) => (
                      <div key={j} className="flex items-center gap-2">
                        <input type="time" aria-label={`${w} début`} className="field-input w-32" value={r.start} onChange={(e) => setWeek(week.map((x, k) => (k === i ? x.map((y, m) => (m === j ? { ...y, start: e.target.value } : y)) : x)))} />
                        <span className="text-muted">→</span>
                        <input type="time" aria-label={`${w} fin`} className="field-input w-32" value={r.end} onChange={(e) => setWeek(week.map((x, k) => (k === i ? x.map((y, m) => (m === j ? { ...y, end: e.target.value } : y)) : x)))} />
                        {r.end && r.start && r.end <= r.start && <Badge tone="info">jusqu’au lendemain</Badge>}
                        <Button size="sm" variant="ghost" aria-label="Retirer la plage" onClick={() => setWeek(week.map((x, k) => (k === i ? x.filter((_, m) => m !== j) : x)))}><Trash2 /></Button>
                      </div>))}
                  </div>
                  <Button size="sm" variant="secondary" onClick={() => setWeek(week.map((x, k) => (k === i ? [...x, { start: '21:00', end: '23:00' }] : x)))}><Plus /> Plage</Button>
                </div>))}
            </div>
            <div className="grid gap-3 sm:grid-cols-[160px_1fr]">
              <TextField label="Durée habituelle (min)" inputMode="numeric" value={step} onChange={(e) => setStep(e.target.value)} />
              <TextField label="Consigne pour la prise de rendez-vous" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
          </div>)}</AsyncView>
      </Card>
      <div className="space-y-6">
        <PublicBooking agentId={agentId} enabled={q.data?.settings?.public_booking ?? false} hasSlots={(q.data?.slots.length ?? 0) > 0} onChange={q.reload} />
        <Exceptions agentId={agentId} title="Indisponibilités et congés" />
      </div>
    </div>
  );
}

/** Ouverture de l'agenda aux demandes de rendez-vous de l'espace citoyen. */
function PublicBooking({ agentId, enabled, hasSlots, onChange }: { agentId: string; enabled: boolean; hasSlots: boolean; onChange: () => Promise<void> }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <Card title="Espace citoyen" icon={<Globe />} description="Les citoyens voient vos créneaux libres et vous envoient des demandes ; vous acceptez, refusez ou proposez un autre créneau.">
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={enabled} disabled={busy} onChange={async (e) => {
          setBusy(true);
          try { unwrap(await supabase.rpc('availability_set_public', { p_agent: agentId, p_enabled: e.target.checked })); toast('success', e.target.checked ? 'Ouvert aux demandes des citoyens' : 'Fermé aux demandes des citoyens'); await onChange(); }
          catch (err) { toast('danger', errorMessage(err)); } finally { setBusy(false); }
        }} />
        <span><strong>Ouvert aux demandes des citoyens</strong><br /><span className="text-xs text-muted">Votre nom, grade et service apparaissent dans l’espace citoyen. Les demandes arrivent dans « Demandes des citoyens ».</span></span>
      </label>
      {enabled && !hasSlots && <div className="mt-3"><Alert tone="warning">Aucune plage enregistrée : les citoyens ne vous verront pas tant que votre semaine type est vide.</Alert></div>}
      {enabled && hasSlots && <Link to="/rendez-vous-citoyens" className="mt-3 inline-block text-sm text-primary underline">Voir les demandes reçues</Link>}
    </Card>
  );
}

function Exceptions({ agentId, title }: { agentId: string | null; title: string }) {
  const toast = useToast();
  const [adding, setAdding] = useState(false);
  const q = useQuery(async () => {
    let r = supabase.from('availability_exceptions').select('*').is('cancelled_at', null).gte('ends_at', new Date().toISOString()).order('starts_at');
    r = agentId ? r.eq('agent_id', agentId) : r.is('agent_id', null);
    return unwrap(await r) as AvailabilityException[];
  }, [agentId]);
  const today = dayKey(new Date());
  const [v, setV] = useState({ kind: agentId ? 'indisponible' : 'fermeture', fromDay: today, fromTime: '00:00', toDay: today, toTime: '23:59', reason: '' });
  const start = parisInstant(v.fromDay, v.fromTime), end = parisInstant(v.toDay, v.toTime);
  return (
    <Card title={title} icon={<CalendarOff />} actions={<Button size="sm" variant="secondary" onClick={() => setAdding(true)}><Plus /> Ajouter</Button>}>
      <AsyncView state={q}>{(rows) => rows.length === 0 ? <EmptyState title="Aucune période à venir" /> : (
        <ul className="divide-y divide-border text-sm">{rows.map((e) => (
          <li key={e.id} className="flex items-center gap-3 py-2.5">
            <Badge tone={e.kind === 'conge' ? 'info' : 'warning'}>{KIND[e.kind]}</Badge>
            <span className="flex-1">{formatDateTime(e.starts_at)} → {formatDateTime(e.ends_at)}{e.reason && <span className="text-muted"> · {e.reason}</span>}</span>
            <Button size="sm" variant="ghost" aria-label="Retirer" onClick={async () => {
              try { unwrap(await supabase.rpc('availability_exception_cancel', { p_id: e.id })); await q.reload(); } catch (err) { toast('danger', errorMessage(err)); }
            }}><Trash2 /></Button>
          </li>))}</ul>)}</AsyncView>
      {adding && (
        <Modal open title={`Ajouter — ${title}`} onClose={() => setAdding(false)} footer={<>
          <Button variant="secondary" onClick={() => setAdding(false)}>Annuler</Button>
          <Button disabled={!(end > start)} onClick={async () => {
            try {
              unwrap(await supabase.rpc('availability_exception_add', { p_agent: agentId, p_kind: v.kind, p_starts: start.toISOString(), p_ends: end.toISOString(), p_reason: v.reason }));
              toast('success', 'Période ajoutée'); setAdding(false); await q.reload();
            } catch (e) { toast('danger', errorMessage(e)); }
          }}>Ajouter</Button></>}>
          {agentId && <SelectField label="Nature" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>
            <option value="indisponible">Indisponibilité exceptionnelle</option><option value="conge">Congé</option></SelectField>}
          <div className="grid grid-cols-2 gap-3">
            <TextField label="Du" type="date" value={v.fromDay} onChange={(e) => setV({ ...v, fromDay: e.target.value })} />
            <TextField label="à" type="time" value={v.fromTime} onChange={(e) => setV({ ...v, fromTime: e.target.value })} />
            <TextField label="Au" type="date" value={v.toDay} onChange={(e) => setV({ ...v, toDay: e.target.value })} />
            <TextField label="à" type="time" value={v.toTime} onChange={(e) => setV({ ...v, toTime: e.target.value })} />
          </div>
          {!(end > start) && <Alert tone="warning">La fin doit être postérieure au début.</Alert>}
          <TextArea label="Motif" value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
        </Modal>)}
    </Card>
  );
}
