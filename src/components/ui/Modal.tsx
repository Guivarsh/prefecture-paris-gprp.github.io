import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from './Button';
import { TextArea } from './Field';
import { Alert } from './Feedback';
import { errorMessage } from '@/lib/errors';

export function Modal({ open, title, onClose, children, footer }: {
  open: boolean; title: string; onClose: () => void; children: ReactNode; footer?: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) d.showModal?.();
    if (!open && d.open) d.close?.();
  }, [open]);
  if (!open) return null;
  return (
    <dialog ref={ref} onClose={onClose} onCancel={onClose} aria-labelledby="modal-title"
      className="w-[min(92vw,560px)] rounded-lg border border-border bg-surface p-0 text-ink backdrop:bg-black/50">
      <header className="border-b border-border px-5 py-3"><h2 id="modal-title" className="text-lg font-semibold">{title}</h2></header>
      <div className="space-y-4 px-5 py-4">{children}</div>
      {footer && <footer className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</footer>}
    </dialog>
  );
}

/** Confirmation d'action sensible, avec motif facultatif ou obligatoire.
 *  `onConfirm` est exécutée une seule fois (prévention des doubles clics). */
export function ConfirmDialog({ open, title, message, confirmLabel = 'Confirmer', tone = 'primary', reason, onConfirm, onClose }: {
  open: boolean; title: string; message: ReactNode; confirmLabel?: string; tone?: 'primary' | 'danger';
  reason?: 'required' | 'optional'; onConfirm: (reason: string) => Promise<void>; onClose: () => void;
}) {
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { if (open) { setText(''); setError(null); setBusy(false); } }, [open]);
  const missing = reason === 'required' && text.trim() === '';
  return (
    <Modal open={open} title={title} onClose={() => !busy && onClose()} footer={<>
      <Button variant="secondary" onClick={onClose} disabled={busy}>Annuler</Button>
      <Button variant={tone} loading={busy} disabled={missing} onClick={async () => {
        setBusy(true); setError(null);
        try { await onConfirm(text.trim()); onClose(); } catch (e) { setError(errorMessage(e)); setBusy(false); }
      }}>{confirmLabel}</Button>
    </>}>
      <div className="text-sm">{message}</div>
      {reason && <TextArea label="Motif" required={reason === 'required'} value={text} onChange={(e) => setText(e.target.value)} />}
      {error && <Alert tone="danger">{error}</Alert>}
    </Modal>
  );
}
