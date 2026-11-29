import { useEffect, useState } from 'react';
import { buildPayslipPdf, type PayslipForPdf } from '@shared/payslipPdf.ts';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { Spinner } from '@/components/ui/Spinner';
import { Alert } from '@/components/ui/Feedback';
import { Modal } from '@/components/ui/Modal';
import type { Payslip } from '@/types/db';

/** Lecture intégrée du bulletin (PDF produit à partir de l'instantané figé). */
export function PayslipViewer({ slip, onClose }: { slip: Payslip; onClose: () => void }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    buildPayslipPdf(slip as unknown as PayslipForPdf).then((b) => !off && setBytes(b)).catch((e: Error) => !off && setError(e.message));
    return () => { off = true; };
  }, [slip]);
  return (
    <Modal open size="lg" title={`Bulletin ${slip.ref} — ${slip.period}${slip.version > 1 ? ` (v${slip.version})` : ''}`} onClose={onClose}>
      {error ? <Alert tone="danger">{error}</Alert> : bytes ? <PdfViewer bytes={bytes} fileName={`${slip.ref}-v${slip.version}.pdf`} /> : <Spinner />}
    </Modal>
  );
}
