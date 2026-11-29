import { useEffect, useMemo, useState } from 'react';
import { CalendarClock, History, ShieldAlert } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap, useQuery } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { Alert, Badge } from '@/components/ui/Feedback';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDateTime } from '@/lib/format';
import type { Appointment, AppointmentHistory, AppointmentStatus, Service } from '@/types/db';
import { dayKey, parisInstant, timeLabel } from './dates';

export const APPT_STATUS: Record<AppointmentStatus, { label: string; tone: 'info' | 'success' | 'neutral' | 'danger' | 'warning' }> = {
  prevu: { label: 'Prévu', tone: 'info' }, confirme: { label: 'Confirmé', tone: 'success' }, annule: { label: 'Annulé', tone: 'danger' },
  termine: { label: 'Terminé', tone: 'neutral' }, absent: { label: 'Absent', tone: 'warning' },
};
export interface DirectoryAgent { id: string; full_name: string; service_id: string | null; active: boolean }

interface FormState {
  visitor_last_name: string; visitor_first_name: string; visitor_birth_date: string; visitor_discord_id: string; organization: string;
  reason: string; day: string; time: string; duration_minutes: string; host_agent_id: string; service_id: string; notes: string; expected_visitor: boolean;
}

export function AppointmentForm({ appointment, defaultDay, agents, services, onClose, onSaved }: {
  appointment?: Appointment; defaultDay: string; agents: DirectoryAgent[]; services: Service[]; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const a = appointment;
  const [v, setV] = useState<FormState>({
    visitor_last_name: a?.visitor_last_name ?? '', visitor_first_name: a?.visitor_first_name ?? '', visitor_birth_date: a?.visitor_birth_date ?? '',
    visitor_discord_id: a?.visitor_discord_id ?? '', organization: a?.organization ?? '', reason: a?.reason ?? '',
    day: a ? dayKey(new Date(a.starts_at)) : defaultDay, time: a ? timeLabel(a.starts_at) : '', duration_minutes: String(a?.duration_minutes ?? 30),
    host_agent_id: a?.host_agent_id ?? '', service_id: a?.service_id ?? '', notes: a?.notes ?? '', expected_visitor: a?.expected_visitor ?? true,
  });
  const [override, setOverride] = useState('');
  const [changeReason, setChangeReason] = useState('');
  const [needOverride, setNeedOverride] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const canOverride = can({ all: ['calendar.override'] });
  const dur = Number(v.duration_minutes);
  const slots = useQuery(async () => {
    if (!v.host_agent_id || !v.day || !Number.isInteger(dur)) return [] as { starts_at: string }[];
    return unwrap(await supabase.rpc('availability_free_slots', { p_agent: v.host_agent_id, p_day: v.day, p_duration: dur })) as { starts_at: string }[];
  }, [v.host_agent_id, v.day, dur]);
  useEffect(() => setNeedOverride(null), [v.day, v.time, v.host_agent_id, v.duration_minutes]);
  const errors = useMemo(() => [
    !v.visitor_last_name.trim() && 'Nom du visiteur obligatoire',
    !v.reason.trim() && 'Motif obligatoire',
    !/^\d{2}:\d{2}$/.test(v.time) && 'Heure obligatoire',
    !(Number.isInteger(dur) && dur >= 5 && dur <= 720) && 'Durée entre 5 et 720 minutes',
    !v.host_agent_id && !v.service_id && 'Agent destinataire ou service obligatoire',
    v.visitor_discord_id && !/^[0-9]{5,25}$/.test(v.visitor_discord_id) && 'Identifiant Discord numérique attendu',
    a && !changeReason.trim() && 'Motif de la modification obligatoire',
    needOverride && !override.trim() && 'Justification de la dérogation obligatoire',
  ].filter(Boolean) as string[], [v, dur, a, changeReason, needOverride, override]);
  const set = (k: keyof FormState) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });

  const submit = async () => {
    setBusy(true);
    try {
      const data = { ...v, starts_at: parisInstant(v.day, v.time).toISOString(), duration_minutes: dur };
      unwrap(await supabase.rpc('appointment_save', { p_id: a?.id ?? null, p_data: data, p_override_reason: needOverride ? override : null, p_change_reason: a ? changeReason : null }));
      toast('success', a ? 'Rendez-vous mis à jour' : 'Rendez-vous créé'); await onSaved(); onClose();
    } catch (e) {
      const msg = errorMessage(e);
      if (canOverride && !needOverride && /disponib|Conflit|fermée|congé|indisponible|n'a défini/i.test(msg)) setNeedOverride(msg);
      else toast('danger', msg);
      setBusy(false);
    }
  };

  return (
    <Modal open size="lg" title={a ? `Modifier ${a.ref}` : 'Nouveau rendez-vous'} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={errors.length > 0} onClick={() => void submit()}>{needOverride ? 'Enregistrer avec dérogation' : 'Enregistrer'}</Button></>}>
      <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-sm font-semibold">Visiteur</legend>
        <TextField label="Nom" required value={v.visitor_last_name} onChange={set('visitor_last_name')} />
        <TextField label="Prénom" value={v.visitor_first_name} onChange={set('visitor_first_name')} />
        <TextField label="Date de naissance" type="date" value={v.visitor_birth_date} onChange={set('visitor_birth_date')} />
        <TextField label="Identifiant Discord (facultatif)" inputMode="numeric" value={v.visitor_discord_id} onChange={set('visitor_discord_id')} />
        <div className="sm:col-span-2"><TextField label="Entreprise ou organisme" value={v.organization} onChange={set('organization')} /></div>
      </fieldset>
      <fieldset className="grid gap-3 sm:grid-cols-2"><legend className="mb-2 text-sm font-semibold">Rendez-vous</legend>
        <SelectField label="Agent destinataire" value={v.host_agent_id} onChange={set('host_agent_id')}>
          <option value="">— Aucun (service) —</option>{agents.filter((x) => x.active).map((x) => <option key={x.id} value={x.id}>{x.full_name}</option>)}
        </SelectField>
        <SelectField label="Service" value={v.service_id} onChange={set('service_id')}>
          <option value="">— Aucun —</option>{services.filter((s) => s.active).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </SelectField>
        <TextField label="Date" type="date" required value={v.day} onChange={set('day')} />
        <div className="grid grid-cols-2 gap-3">
          <TextField label="Heure" type="time" required value={v.time} onChange={set('time')} />
          <TextField label="Durée (min)" inputMode="numeric" value={v.duration_minutes} onChange={set('duration_minutes')} />
        </div>
        {v.host_agent_id && (
          <div className="sm:col-span-2">
            <p className="field-label">Créneaux libres de l’agent ce jour</p>
            {slots.loading ? <p className="text-xs text-muted">Recherche…</p> : (slots.data ?? []).length === 0
              ? <p className="text-xs text-muted">Aucun créneau libre selon ses disponibilités.</p>
              : <div className="flex flex-wrap gap-1.5">{(slots.data ?? []).slice(0, 24).map((s) => (
                  <button key={s.starts_at} type="button" onClick={() => setV({ ...v, time: timeLabel(s.starts_at), day: dayKey(new Date(s.starts_at)) })}
                    className={`rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset ${timeLabel(s.starts_at) === v.time ? 'bg-primary text-primary-ink ring-primary' : 'bg-primary-soft text-primary ring-primary/20 hover:bg-primary/15'}`}>
                    {timeLabel(s.starts_at)}</button>))}</div>}
          </div>)}
        <div className="sm:col-span-2"><TextArea label="Motif" required value={v.reason} onChange={set('reason')} /></div>
        <div className="sm:col-span-2"><TextArea label="Notes" value={v.notes} onChange={set('notes')} /></div>
      </fieldset>
      <label className="flex items-start gap-2 rounded-lg border border-border p-3 text-sm">
        <input type="checkbox" className="mt-1" checked={v.expected_visitor} onChange={(e) => setV({ ...v, expected_visitor: e.target.checked })} />
        <span><strong>Visiteur attendu</strong><br /><span className="text-muted">Transmis automatiquement à l’espace Sécurité, et mis à jour en cas de déplacement ou d’annulation.</span></span>
      </label>
      {a && <TextArea label="Motif de la modification" required value={changeReason} onChange={(e) => setChangeReason(e.target.value)} />}
      {needOverride && (<>
        <Alert tone="warning" title="Dérogation nécessaire">{needOverride}</Alert>
        <TextArea label="Justification de la dérogation (journalisée)" required value={override} onChange={(e) => setOverride(e.target.value)} />
      </>)}
      {errors.length > 0 && <Alert tone="warning"><ul className="list-disc pl-4">{errors.map((e) => <li key={e}>{e}</li>)}</ul></Alert>}
    </Modal>
  );
}

export function AppointmentDetail({ appointment, agents, services, onClose, onEdit, onChanged }: {
  appointment: Appointment; agents: DirectoryAgent[]; services: Service[]; onClose: () => void; onEdit: () => void; onChanged: () => Promise<void>;
}) {
  const { can } = useAuth();
  const toast = useToast();
  const a = appointment;
  const [status, setStatus] = useState<AppointmentStatus | null>(null);
  const hist = useQuery(async () => can({ any: ['calendar.read', 'calendar.write'] })
    ? unwrap(await supabase.from('appointment_history').select('*').eq('appointment_id', a.id).order('at', { ascending: false })) as AppointmentHistory[] : [], [a.id]);
  const open = a.status === 'prevu' || a.status === 'confirme';
  const host = agents.find((x) => x.id === a.host_agent_id)?.full_name;
  const service = services.find((s) => s.id === a.service_id)?.name;
  const row = (k: string, v: React.ReactNode) => v ? <><dt className="text-muted">{k}</dt><dd>{v}</dd></> : null;
  return (
    <Modal open size="lg" title={`${a.visitor_first_name ?? ''} ${a.visitor_last_name}`.trim()} onClose={onClose} footer={<>
      {open && can({ all: ['calendar.write'] }) && <Button variant="secondary" onClick={onEdit}>Modifier / déplacer</Button>}
      {open && <>
        {a.status === 'prevu' && <Button variant="secondary" onClick={() => setStatus('confirme')}>Confirmer</Button>}
        <Button variant="secondary" onClick={() => setStatus('termine')}>Terminé</Button>
        <Button variant="secondary" onClick={() => setStatus('absent')}>Absent</Button>
        <Button variant="danger" onClick={() => setStatus('annule')}>Annuler</Button></>}
      <Button onClick={onClose}>Fermer</Button></>}>
      <div className="flex flex-wrap items-center gap-2">
        <Badge tone={APPT_STATUS[a.status].tone}>{APPT_STATUS[a.status].label}</Badge>
        <span className="font-mono text-xs text-muted">{a.ref}</span>
        {a.expected_visitor && <Badge tone="info"><ShieldAlert className="h-3 w-3" /> Visiteur attendu (Sécurité)</Badge>}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-5 gap-y-2 text-sm">
        {row('Date', <span className="flex items-center gap-1.5"><CalendarClock className="h-4 w-4 text-muted" />{formatDateTime(a.starts_at)} — {a.duration_minutes} min</span>)}
        {row('Agent', host)}{row('Service', service)}{row('Motif', a.reason)}{row('Organisme', a.organization)}
        {row('Naissance', a.visitor_birth_date)}{row('Discord', a.visitor_discord_id && <span className="font-mono text-xs">{a.visitor_discord_id}</span>)}
        {row('Notes', a.notes && <span className="whitespace-pre-wrap">{a.notes}</span>)}
        {row('Dérogation', a.override_reason && <span className="text-warning">{a.override_reason}</span>)}
      </dl>
      {(hist.data ?? []).length > 0 && (
        <div><p className="mb-2 flex items-center gap-1.5 text-sm font-semibold"><History className="h-4 w-4" /> Historique</p>
          <ol className="space-y-1.5 border-l border-border pl-3 text-xs">{(hist.data ?? []).map((h) => (
            <li key={h.id}><strong>{h.action}</strong> — {formatDateTime(h.at)}{h.actor_name && ` par ${h.actor_name}`}{h.reason && <span className="text-muted"> · {h.reason}</span>}</li>))}</ol>
        </div>)}
      {status && <ConfirmDialog open title={`Passer le rendez-vous en « ${APPT_STATUS[status].label} »`} tone={status === 'annule' ? 'danger' : 'primary'}
        reason={status === 'annule' ? 'required' : 'optional'} message={a.expected_visitor ? 'L’espace Sécurité sera mis à jour.' : 'Le changement est historisé.'}
        onClose={() => setStatus(null)} onConfirm={async (reason) => {
          unwrap(await supabase.rpc('appointment_set_status', { p_id: a.id, p_status: status, p_reason: reason || null }));
          toast('success', 'Rendez-vous mis à jour'); await onChanged(); onClose();
        }} />}
    </Modal>
  );
}
