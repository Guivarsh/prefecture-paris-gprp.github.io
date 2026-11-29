import { useState } from 'react';
import { CalendarX2, Gavel, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useQuery, unwrap } from '@/lib/useQuery';
import { useAuth } from '@/auth/AuthProvider';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { ConfirmDialog, Modal } from '@/components/ui/Modal';
import { SelectField, TextArea, TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';

interface Absence { id: string; starts_on: string; ends_on: string; reason: string; origin: string; status: 'declaree' | 'validee' | 'refusee' | 'annulee' | 'supprimee'; decision_note: string | null; created_by_name: string | null; created_at: string }
interface Sanction { id: string; ref: string; kind: string; facts_on: string | null; reason: string; starts_on: string | null; ends_on: string | null; amount: number | null;
  status: string; agent_observations: string | null; decided_by_name: string | null; created_at: string }
const ABS: Record<Absence['status'], { l: string; t: 'warning' | 'success' | 'danger' | 'neutral' }> = { declaree: { l: 'À valider', t: 'warning' }, validee: { l: 'Validée', t: 'success' }, refusee: { l: 'Refusée', t: 'danger' }, annulee: { l: 'Annulée', t: 'neutral' }, supprimee: { l: 'Supprimée', t: 'neutral' } };
const KINDS: Record<string, string> = { avertissement: 'Avertissement', blame: 'Blâme', exclusion: 'Exclusion temporaire', retrogradation: 'Rétrogradation', licenciement: 'Licenciement', autre: 'Autre décision' };
const SST: Record<string, string> = { notifiee: 'Notifiée', contestee: 'Observations reçues', confirmee: 'Confirmée', annulee: 'Annulée', terminee: 'Terminée' };

/** Absences et décisions RH d'un agent — vue RH (mode « rh ») ou vue de l'agent (« self »). */
export function HrRecords({ agentId, mode }: { agentId: string; mode: 'rh' | 'self' }) {
  const { can } = useAuth();
  const toast = useToast();
  const [absForm, setAbsForm] = useState(false);
  const [remove, setRemove] = useState<Absence | null>(null);
  const [sanForm, setSanForm] = useState(false);
  const [decide, setDecide] = useState<{ id: string; status: string; kind: 'abs' | 'san' } | null>(null);
  const [observe, setObserve] = useState<Sanction | null>(null);
  const q = useQuery(async () => {
    const [a, s] = await Promise.all([
      supabase.from('hr_absences').select('*').eq('agent_id', agentId).neq('status', 'supprimee').order('starts_on', { ascending: false }),
      supabase.from('hr_sanctions').select('*').eq('agent_id', agentId).order('created_at', { ascending: false }),
    ]);
    return { abs: (a.error ? [] : a.data) as Absence[], san: (s.error ? [] : s.data) as Sanction[] };
  }, [agentId]);
  const rhAbs = mode === 'rh' && can({ all: ['rh.absences'] });
  const rhSan = mode === 'rh' && can({ all: ['rh.sanctions'] });
  return (
    <>
      <Card title={mode === 'self' ? 'Mes absences' : 'Absences'} icon={<CalendarX2 />}
        actions={(rhAbs || mode === 'self') && <Button size="sm" variant="secondary" onClick={() => setAbsForm(true)}>{mode === 'self' ? 'Demander une absence' : 'Déclarer une absence'}</Button>}>
        {(q.data?.abs ?? []).length === 0 ? <p className="text-sm text-muted">Aucune absence.</p> : (
          <ul className="divide-y divide-border text-sm">{q.data!.abs.map((a) => (
            <li key={a.id} className="flex flex-wrap items-center gap-2 py-2">
              <span className="flex-1">Du {formatDate(a.starts_on)} au {formatDate(a.ends_on)} — {a.reason}{a.decision_note && <span className="text-muted"> · {a.decision_note}</span>}</span>
              <Badge tone={ABS[a.status].t}>{ABS[a.status].l}</Badge>
              {rhAbs && a.status === 'declaree' && <><Button size="sm" onClick={() => setDecide({ id: a.id, status: 'validee', kind: 'abs' })}>Valider</Button>
                <Button size="sm" variant="secondary" onClick={() => setDecide({ id: a.id, status: 'refusee', kind: 'abs' })}>Refuser</Button></>}
              {(rhAbs || (mode === 'self' && a.origin !== 'sanction')) && (a.status === 'declaree' || a.status === 'validee') &&
                <Button size="sm" variant="ghost" onClick={() => setRemove(a)}><Trash2 /> Supprimer</Button>}
            </li>))}</ul>)}
      </Card>
      {(mode === 'self' ? (q.data?.san ?? []).length > 0 : can({ any: ['rh.sanctions', 'rh.read'] })) && (
        <Card title={mode === 'self' ? 'Décisions RH me concernant' : 'Sanctions et décisions RH'} icon={<Gavel />}
          actions={rhSan && <Button size="sm" variant="secondary" onClick={() => setSanForm(true)}>Nouvelle décision</Button>}>
          {(q.data?.san ?? []).length === 0 ? <p className="text-sm text-muted">Aucune décision.</p> : (
            <ul className="space-y-3 text-sm">{q.data!.san.map((s) => (
              <li key={s.id} className="rounded-lg border border-border p-3">
                <p className="flex flex-wrap items-center gap-2"><span className="font-mono text-xs">{s.ref}</span><strong>{KINDS[s.kind]}</strong><Badge tone={s.status === 'annulee' ? 'neutral' : 'warning'}>{SST[s.status]}</Badge></p>
                <p className="mt-1">{s.reason}</p>
                <p className="text-xs text-muted">{s.facts_on && `Faits du ${formatDate(s.facts_on)} · `}{s.starts_on && `Effet du ${formatDate(s.starts_on)}${s.ends_on ? ` au ${formatDate(s.ends_on)}` : ''} · `}{formatDateTime(s.created_at)} · {s.decided_by_name}</p>
                {s.agent_observations && <p className="mt-2 rounded bg-surface-2 p-2 text-xs"><strong>Observations de l’agent :</strong> {s.agent_observations}</p>}
                <div className="mt-2 flex gap-1">
                  {mode === 'self' && !s.agent_observations && ['notifiee', 'confirmee'].includes(s.status) && <Button size="sm" variant="secondary" onClick={() => setObserve(s)}>Présenter mes observations</Button>}
                  {rhSan && !['annulee', 'terminee'].includes(s.status) && <>
                    <Button size="sm" variant="secondary" onClick={() => setDecide({ id: s.id, status: 'confirmee', kind: 'san' })}>Confirmer</Button>
                    <Button size="sm" variant="secondary" onClick={() => setDecide({ id: s.id, status: 'terminee', kind: 'san' })}>Terminer</Button>
                    <Button size="sm" variant="ghost" onClick={() => setDecide({ id: s.id, status: 'annulee', kind: 'san' })}>Annuler</Button></>}
                </div>
              </li>))}</ul>)}
        </Card>)}
      {absForm && <AbsenceForm agentId={agentId} onClose={() => setAbsForm(false)} onDone={q.reload} />}
      {remove && <ConfirmDialog open title="Supprimer l’absence" tone="danger" confirmLabel="Supprimer" reason="optional"
        message={<>Absence du {formatDate(remove.starts_on)} au {formatDate(remove.ends_on)} : elle sera retirée du calendrier et des listes. {mode === 'self' ? 'La direction en sera informée.' : 'L’agent en sera informé.'}</>}
        onClose={() => setRemove(null)}
        onConfirm={async (r) => { unwrap(await supabase.rpc('hr_absence_delete', { p_id: remove.id, p_reason: r || null })); toast('success', 'Absence supprimée'); await q.reload(); }} />}
      {sanForm && <SanctionForm agentId={agentId} onClose={() => setSanForm(false)} onDone={q.reload} />}
      {decide && <ConfirmDialog open title="Décision" reason={decide.status === 'validee' ? 'optional' : 'required'} tone={decide.status === 'annulee' || decide.status === 'refusee' ? 'danger' : 'primary'}
        message="La décision est historisée et l’agent est notifié." onClose={() => setDecide(null)} onConfirm={async (r) => {
          if (decide.kind === 'abs') unwrap(await supabase.rpc('hr_absence_decide', { p_id: decide.id, p_status: decide.status, p_note: r || null }));
          else unwrap(await supabase.rpc('hr_sanction_transition', { p_id: decide.id, p_status: decide.status, p_note: r }));
          toast('success', 'Décision enregistrée'); await q.reload();
        }} />}
      {observe && <ConfirmDialog open title={`Observations sur ${observe.ref}`} reason="required" confirmLabel="Transmettre"
        message="Vos observations sont transmises aux Ressources humaines et conservées avec la décision. Elles ne peuvent être présentées qu’une fois."
        onClose={() => setObserve(null)} onConfirm={async (r) => { unwrap(await supabase.rpc('hr_sanction_observe', { p_id: observe.id, p_text: r })); toast('success', 'Observations transmises'); await q.reload(); }} />}
    </>
  );
}

function AbsenceForm({ agentId, onClose, onDone }: { agentId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ from: '', to: '', reason: '' });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Absence" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.from || !v.to || v.to < v.from || !v.reason.trim()} onClick={async () => {
        setBusy(true);
        try {
          let path: string | null = null;
          if (file) {
            path = `${agentId}/justificatifs/${crypto.randomUUID().slice(0, 8)}-${file.name.replace(/[^\w.-]+/g, '_')}`;
            const up = await supabase.storage.from('hr-files').upload(path, file, { contentType: file.type });
            if (up.error) throw up.error;
          }
          unwrap(await supabase.rpc('hr_absence_declare', { p_agent: agentId, p_from: v.from, p_to: v.to, p_reason: v.reason, p_justification: path }));
          toast('success', 'Absence enregistrée'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Enregistrer</Button></>}>
      <div className="grid grid-cols-2 gap-3">
        <TextField label="Du" type="date" required value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />
        <TextField label="Au" type="date" required value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />
      </div>
      <TextArea label="Motif" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
      <label className="block"><span className="field-label">Justificatif (facultatif)</span><input type="file" accept=".pdf,image/*" className="field-input" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></label>
    </Modal>
  );
}

function SanctionForm({ agentId, onClose, onDone }: { agentId: string; onClose: () => void; onDone: () => Promise<void> }) {
  const toast = useToast();
  const [v, setV] = useState({ kind: 'avertissement', reason: '', facts: '', from: '', to: '', amount: '' });
  const [busy, setBusy] = useState(false);
  return (
    <Modal open title="Nouvelle décision RH" onClose={onClose} footer={<>
      <Button variant="secondary" onClick={onClose}>Annuler</Button>
      <Button loading={busy} disabled={!v.reason.trim() || (v.kind === 'exclusion' && !v.from)} onClick={async () => {
        setBusy(true);
        try {
          unwrap(await supabase.rpc('hr_sanction_create', { p_agent: agentId, p_kind: v.kind, p_reason: v.reason, p_facts: v.facts || null, p_from: v.from || null,
            p_to: v.to || null, p_amount: v.amount ? Number(v.amount) : null }));
          toast('success', 'Décision notifiée à l’agent'); await onDone(); onClose();
        } catch (e) { toast('danger', errorMessage(e)); setBusy(false); }
      }}>Notifier</Button></>}>
      <SelectField label="Nature" value={v.kind} onChange={(e) => setV({ ...v, kind: e.target.value })}>{Object.entries(KINDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</SelectField>
      <TextArea label="Motif" required value={v.reason} onChange={(e) => setV({ ...v, reason: e.target.value })} />
      <div className="grid grid-cols-3 gap-3">
        <TextField label="Date des faits" type="date" value={v.facts} onChange={(e) => setV({ ...v, facts: e.target.value })} />
        <TextField label="Effet du" type="date" required={v.kind === 'exclusion'} value={v.from} onChange={(e) => setV({ ...v, from: e.target.value })} />
        <TextField label="au" type="date" value={v.to} onChange={(e) => setV({ ...v, to: e.target.value })} />
      </div>
      <p className="text-xs text-muted">L’agent est notifié et peut présenter ses observations. Une exclusion crée automatiquement l’absence correspondante.</p>
    </Modal>
  );
}
