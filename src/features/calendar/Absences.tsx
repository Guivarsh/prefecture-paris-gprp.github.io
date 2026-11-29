import { useState } from 'react';
import { CalendarX2, Paperclip, Trash2 } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { Modal, ConfirmDialog } from '@/components/ui/Modal';
import { Badge } from '@/components/ui/Feedback';
import { Button } from '@/components/ui/Button';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { formatDate, formatDateTime } from '@/lib/format';

export interface CalendarAbsence {
  id: string; agent_id: string; agent_name: string; starts_on: string; ends_on: string; status: 'declaree' | 'validee'; origin: 'rh' | 'agent' | 'sanction';
  reason: string | null; created_by_name: string | null; created_at: string; decided_by_name: string | null; decided_at: string | null;
  decision_note: string | null; justification_path: string | null; details: boolean; can_delete: boolean; mine: boolean;
}

export async function loadAbsences(from: string, to: string): Promise<CalendarAbsence[]> {
  const r = await supabase.rpc('calendar_absences', { p_from: from, p_to: to });
  // Migration absente : le calendrier reste utilisable sans les absences.
  if (r.error) return [];
  return (r.data ?? []) as CalendarAbsence[];
}

/** Une absence couvre-t-elle ce jour (AAAA-MM-JJ) ? */
export const covers = (a: CalendarAbsence, day: string) => a.starts_on <= day && a.ends_on >= day;

const ORIGIN: Record<CalendarAbsence['origin'], string> = { rh: 'Déclarée par la direction', agent: 'Demandée par l’agent', sanction: 'Liée à une décision RH' };

/** Pastille d'absence (journée entière) dans les vues du calendrier. */
export function AbsenceChip({ a, onOpen, compact = false }: { a: CalendarAbsence; onOpen: (a: CalendarAbsence) => void; compact?: boolean }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onOpen(a); }} title={`Absent : ${a.agent_name}`}
      className={`flex w-full items-center gap-1 truncate rounded border px-1 text-left text-[11px] ${a.status === 'validee'
        ? 'border-warning/40 bg-warning/15 text-warning' : 'border-dashed border-warning/40 bg-warning/5 text-warning'}`}>
      <CalendarX2 className="h-3 w-3 shrink-0" aria-hidden />
      <span className="truncate">{compact ? `Absent · ${a.agent_name.split(' ').pop()}` : `Absent : ${a.agent_name}`}</span>
    </button>
  );
}

export function AbsenceDetail({ a, onClose, onDeleted }: { a: CalendarAbsence; onClose: () => void; onDeleted: () => Promise<void> | void }) {
  const toast = useToast();
  const [confirm, setConfirm] = useState(false);
  const days = Math.round((Date.parse(a.ends_on) - Date.parse(a.starts_on)) / 86400000) + 1;
  async function openJustification() {
    if (!a.justification_path) return;
    const { data, error } = await supabase.storage.from('hr-files').createSignedUrl(a.justification_path, 300);
    if (error || !data) toast('danger', errorMessage(error)); else window.open(data.signedUrl, '_blank', 'noopener');
  }
  return (
    <>
      <Modal open title={`Absence — ${a.agent_name}`} onClose={onClose} footer={<>
        {a.can_delete && <Button variant="danger" onClick={() => setConfirm(true)}><Trash2 /> Supprimer l’absence</Button>}
        <Button variant="secondary" onClick={onClose}>Fermer</Button></>}>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted">Période</dt>
          <dd>{a.starts_on === a.ends_on ? `Le ${formatDate(a.starts_on)}` : `Du ${formatDate(a.starts_on)} au ${formatDate(a.ends_on)}`} <span className="text-muted">({days} jour{days > 1 ? 's' : ''})</span></dd>
          <dt className="text-muted">Statut</dt>
          <dd><Badge tone={a.status === 'validee' ? 'success' : 'warning'}>{a.status === 'validee' ? 'Validée' : 'En attente de validation'}</Badge></dd>
          {a.details ? <>
            <dt className="text-muted">Motif</dt><dd className="whitespace-pre-wrap">{a.reason}</dd>
            <dt className="text-muted">Origine</dt><dd>{ORIGIN[a.origin]}{a.created_by_name ? ` (${a.created_by_name}, ${formatDateTime(a.created_at)})` : ''}</dd>
            {a.decided_by_name && <><dt className="text-muted">Décision</dt><dd>{a.decided_by_name}{a.decided_at ? `, ${formatDateTime(a.decided_at)}` : ''}{a.decision_note ? ` — ${a.decision_note}` : ''}</dd></>}
            {a.justification_path && <><dt className="text-muted">Justificatif</dt><dd><button type="button" className="inline-flex items-center gap-1 text-primary underline" onClick={() => void openJustification()}><Paperclip className="h-3.5 w-3.5" /> Ouvrir</button></dd></>}
          </> : <><dt className="text-muted">Détail</dt><dd className="text-muted">Le motif n’est visible que par l’agent et les ressources humaines.</dd></>}
        </dl>
        {a.origin === 'sanction' && a.mine && !a.can_delete && <p className="text-xs text-muted">Cette absence découle d’une décision RH : seule la direction peut la supprimer.</p>}
      </Modal>
      {confirm && <ConfirmDialog open title="Supprimer l’absence" tone="danger" confirmLabel="Supprimer" reason="optional"
        message={<>L’absence de <strong>{a.agent_name}</strong> du {formatDate(a.starts_on)} au {formatDate(a.ends_on)} sera retirée du calendrier et des listes.
          {a.mine ? ' La direction en sera informée.' : ' L’agent en sera informé.'} La suppression reste tracée dans le journal d’audit.</>}
        onClose={() => setConfirm(false)}
        onConfirm={async (reason) => {
          unwrap(await supabase.rpc('hr_absence_delete', { p_id: a.id, p_reason: reason || null }));
          toast('success', 'Absence supprimée'); onClose(); await onDeleted();
        }} />}
    </>
  );
}
