import { useMemo, useState } from 'react';
import { Download, FileText } from 'lucide-react';
import { avisSvg, type AvisDoc } from '@shared/avisDoc.ts';
import { supabase } from '@/lib/supabase';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { Modal } from '@/components/ui/Modal';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/errors';
import type { Assessment } from '@/types/db';

/** Avis d'imposition dessiné à partir de l'instantané du bulletin, tampon selon le statut actuel. */
export function AvisImage({ a, className = '' }: { a: Assessment; className?: string }) {
  const svg = useMemo(() => avisSvg(a as unknown as AvisDoc), [a]);
  return <div className={`overflow-hidden rounded-lg border border-border bg-white [&>svg]:h-auto [&>svg]:w-full ${className}`}
    role="img" aria-label={`Avis d’imposition ${a.ref}`} dangerouslySetInnerHTML={{ __html: svg }} />;
}

/** Téléchargement de l'image produite pour Discord (disponible quand elle correspond au statut actuel). */
export function AvisDownload({ a }: { a: Assessment }) {
  const toast = useToast();
  if (a.image_status !== 'generated' || !a.image_path) return null;
  return <Button size="sm" variant="secondary" onClick={async () => {
    const { data, error } = await supabase.storage.from('company-files').createSignedUrl(a.image_path!, 300, { download: `${a.ref}.png` });
    if (error || !data) toast('danger', errorMessage(error)); else window.open(data.signedUrl, '_blank', 'noopener');
  }}><Download /> Télécharger l’image</Button>;
}

/** Dernier avis en vigueur (à payer d'abord), affiché en grand dans l'espace entreprise. */
export function LatestAvis({ assessments }: { assessments: Assessment[] }) {
  const current = assessments.filter((a) => a.status === 'a_payer' || a.status === 'payee');
  const [i, setI] = useState(0);
  if (current.length === 0) return null;
  const sorted = [...current].sort((x, y) => (x.status === y.status ? y.issued_at.localeCompare(x.issued_at) : x.status === 'a_payer' ? -1 : 1));
  const a = sorted[Math.min(i, sorted.length - 1)]!;
  const toPay = current.filter((x) => x.status === 'a_payer').length;
  return (
    <Card title="Avis d’imposition" icon={<FileText />}
      description={toPay ? `${toPay} avis à payer. Une fois le paiement enregistré par la Préfecture, le tampon passe à « PAYÉ ».` : 'Tous vos avis sont payés.'}
      actions={<div className="flex flex-wrap items-center gap-2">
        {sorted.length > 1 && <>
          <Button size="sm" variant="ghost" disabled={i === 0} onClick={() => setI(i - 1)}>← Plus récent</Button>
          <span className="text-xs text-muted">{i + 1} / {sorted.length}</span>
          <Button size="sm" variant="ghost" disabled={i >= sorted.length - 1} onClick={() => setI(i + 1)}>Plus ancien →</Button></>}
        <AvisDownload a={a} />
      </div>}>
      <AvisImage a={a} className="mx-auto max-w-2xl" />
    </Card>
  );
}

export function AvisModal({ a, onClose }: { a: Assessment; onClose: () => void }) {
  return (
    <Modal open size="lg" title={`Avis d’imposition ${a.ref}`} onClose={onClose}
      footer={<><AvisDownload a={a} /><Button variant="secondary" onClick={onClose}>Fermer</Button></>}>
      <AvisImage a={a} />
    </Modal>
  );
}
