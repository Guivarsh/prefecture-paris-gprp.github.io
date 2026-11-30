import { useEffect, useState } from 'react';
import { buildContractPdf, type ContractDoc } from '@shared/contract.ts';
import { buildContractFile, HAND_FONT, type FilledFile } from '@shared/contractFile.ts';
import { supabase } from '@/lib/supabase';
import { loadPdfText } from '@/lib/pdfjs';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { OfficeViewer } from '@/components/ui/OfficeViewer';
import { Spinner } from '@/components/ui/Spinner';
import { Alert } from '@/components/ui/Feedback';
import type { Contract, ContractSignatureRow, ContractVersion } from '@/types/db';

/** Télécharge le fichier modèle figé dans la version (Word, odt ou PDF). */
export async function loadTemplateFile(path: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from('contract-templates').download(path);
  if (error || !data) throw new Error(`Modèle de contrat inaccessible : ${error?.message ?? path}`);
  return new Uint8Array(await data.arrayBuffer());
}

/** Contrat Word rempli → PDF affiché et téléchargé (un .odt reste affiché tel quel). */
async function asPdf(f: FilledFile): Promise<FilledFile> {
  if (f.format !== 'docx') return f;
  const { docxToPdf } = await import('@/lib/docxToPdf');
  return { bytes: await docxToPdf(f.bytes), format: 'pdf', mime: 'application/pdf', fileName: f.fileName.replace(/\.docx$/, '.pdf') };
}

let handFont: Promise<Uint8Array | null> | null = null;
/** Police manuscrite des signatures, intégrée aux contrats Word. */
export function loadHandFont(): Promise<Uint8Array | null> {
  handFont ??= fetch(`${import.meta.env.BASE_URL}fonts/${HAND_FONT.file}`)
    .then(async (r) => (r.ok ? new Uint8Array(await r.arrayBuffer()) : null)).catch(() => null);
  return handFont;
}

/** Affiche la version exacte d'un contrat, produite à partir de l'instantané
 *  figé (même rendu que l'archive serveur) : PDF intégré, ou document Word /
 *  odt rempli à partir du modèle fichier. */
export function ContractDocument({ contract, version, signatures }: { contract: Contract; version: ContractVersion; signatures: ContractSignatureRow[] }) {
  const [out, setOut] = useState<FilledFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    setOut(null); setError(null);
    const doc: ContractDoc = { ref: contract.ref, kind: contract.kind, version: version.version, status: contract.status, data: version.data,
      template: version.template, content_hash: version.content_hash, signatures: signatures.filter((s) => s.version_id === version.id) };
    const file = version.template.file;
    const job: Promise<FilledFile> = file
      ? Promise.all([loadTemplateFile(file.path), loadHandFont(), file.format === 'pdf' ? loadPdfText() : null])
        .then(([tpl, font, pdfText]) => buildContractFile(doc, tpl, { handFont: font, pdfText })).then(asPdf)
      : buildContractPdf(doc).then((bytes) => ({ bytes, format: 'pdf' as const, mime: 'application/pdf', fileName: `${contract.ref}-v${version.version}.pdf` }));
    job.then((r) => { if (!off) setOut(r); }).catch((e: Error) => !off && setError(e.message));
    return () => { off = true; };
  }, [contract, version, signatures]);
  if (error) return <Alert tone="danger">Génération du document impossible : {error}</Alert>;
  if (!out) return <Spinner label="Préparation du document…" />;
  if (out.format === 'pdf') return <PdfViewer bytes={out.bytes} fileName={out.fileName} />;
  return <OfficeViewer bytes={out.bytes} format={out.format} mime={out.mime} fileName={out.fileName} />;
}
