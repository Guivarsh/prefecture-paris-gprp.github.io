import { useEffect, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { Alert } from '@/components/ui/Feedback';
import { TextField } from '@/components/ui/Field';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import { periodOf, periodRange } from '@/lib/period';

type Preview = { declarations: number; companies: number; assessments: number; payments: number; penalties: number; currentStart: string | null };
const CONFIRM = 'REMETTRE A ZERO';

/** Remise à zéro des déclarations antérieures à une semaine (copie archivée). */
export function FiscalResetButton({ onDone }: { onDone: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="danger" onClick={() => setOpen(true)}><RotateCcw /> Remise à zéro</Button>
      {open && <FiscalResetModal onClose={() => setOpen(false)} onDone={() => { setOpen(false); onDone(); }} />}
    </>
  );
}

function FiscalResetModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [from, setFrom] = useState(periodOf(new Date()));
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const valid = /^\d{4}-S\d{2}$/.test(from);

  useEffect(() => {
    if (!valid) { setPreview(null); return; }
    let alive = true;
    setError(null);
    supabase.rpc('fiscal_reset_preview', { p_from: from }).then(({ data, error: e }) => {
      if (!alive) return;
      if (e) { setError(errorMessage(e)); setPreview(null); } else setPreview(data as Preview);
    });
    return () => { alive = false; };
  }, [from, valid]);

  async function run() {
    setBusy(true); setError(null);
    const { data, error: e } = await supabase.rpc('fiscal_reset', { p_from: from, p_confirm: confirm.trim(), p_reason: reason.trim() || null });
    setBusy(false);
    if (e) { setError(errorMessage(e)); return; }
    toast('success', `Remise à zéro effectuée : ${(data as Preview).declarations} déclaration(s) retirée(s). Le suivi repart de ${from}.`);
    onDone();
  }

  return (
    <Modal open title="Remise à zéro des déclarations" onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button variant="danger" loading={busy} disabled={!valid || !preview || confirm.trim() !== CONFIRM} onClick={run}><RotateCcw /> Remettre à zéro</Button>
    </>}>
      <div className="space-y-4">
        <p className="text-sm">Toutes les déclarations des semaines <strong>antérieures</strong> à la semaine choisie sont retirées, avec leurs bulletins d’imposition, pénalités et paiements. Le suivi fiscal repart de cette semaine : aucune semaine précédente ne sera plus exigée ni majorée.</p>
        <TextField label="Repartir de la semaine" value={from} onChange={(e) => setFrom(e.target.value.trim().toUpperCase())}
          hint={valid ? periodRange(from) : 'Format AAAA-Snn, par ex. 2026-S48'} />
        {error && <Alert tone="danger">{error}</Alert>}
        {preview && (
          <Alert tone="warning">
            Seront retirés : <strong>{preview.declarations}</strong> déclaration(s) de <strong>{preview.companies}</strong> entreprise(s), {preview.assessments} bulletin(s), {preview.penalties} pénalité(s) et {preview.payments} paiement(s).
            Début du suivi actuel : {preview.currentStart ?? '—'}. Une copie intégrale est conservée dans l’archive.
          </Alert>)}
        <TextField label="Motif (facultatif)" value={reason} onChange={(e) => setReason(e.target.value)} />
        <TextField label={`Pour confirmer, tapez ${CONFIRM}`} value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
      </div>
    </Modal>
  );
}
