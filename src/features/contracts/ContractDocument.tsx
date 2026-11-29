import { useEffect, useState } from 'react';
import { buildContractPdf, type ContractDoc } from '@shared/contract.ts';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { Spinner } from '@/components/ui/Spinner';
import { Alert } from '@/components/ui/Feedback';
import type { Contract, ContractSignatureRow, ContractVersion } from '@/types/db';

/** Affiche le PDF de la version exacte d'un contrat (généré à partir de
 *  l'instantané figé : même rendu que l'archive serveur). */
export function ContractDocument({ contract, version, signatures }: { contract: Contract; version: ContractVersion; signatures: ContractSignatureRow[] }) {
  const [bytes, setBytes] = useState<Uint8Array | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    const doc: ContractDoc = { ref: contract.ref, kind: contract.kind, version: version.version, status: contract.status, data: version.data,
      template: version.template, content_hash: version.content_hash, signatures: signatures.filter((s) => s.version_id === version.id) };
    buildContractPdf(doc).then((b) => { if (!off) setBytes(b); }).catch((e: Error) => !off && setError(e.message));
    return () => { off = true; };
  }, [contract, version, signatures]);
  if (error) return <Alert tone="danger">Génération du document impossible : {error}</Alert>;
  if (!bytes) return <Spinner label="Préparation du document…" />;
  return <PdfViewer bytes={bytes} fileName={`${contract.ref}-v${version.version}.pdf`} />;
}
