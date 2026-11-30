import { useEffect, useState } from 'react';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';
import { loadPdfText } from '@/lib/pdfjs';
import { PdfViewer } from '@/components/ui/PdfViewer';
import { OfficeViewer } from '@/components/ui/OfficeViewer';
import { Spinner } from '@/components/ui/Spinner';
import { Alert } from '@/components/ui/Feedback';
import type { FilledFile } from '@shared/contractFile.ts';
import { loadHandFont } from '@/features/contracts/ContractDocument';
import { buildGeneratedFile, type DocTemplate, type DocTemplateVersion, type GeneratedDoc } from './engine';

export type TemplateRow = DocTemplate & { last: DocTemplateVersion | undefined; versions: DocTemplateVersion[] };

export async function loadTemplates(): Promise<TemplateRow[]> {
  const [t, v] = await Promise.all([supabase.from('doc_templates').select('*').order('name'),
    supabase.from('doc_template_versions').select('*').order('version', { ascending: false })]);
  const versions = unwrap(v) as DocTemplateVersion[];
  return (unwrap(t) as DocTemplate[]).map((x) => {
    const vs = versions.filter((y) => y.template_id === x.id);
    return { ...x, versions: vs, last: vs[0] };
  });
}

export async function loadTemplateBytes(path: string): Promise<Uint8Array> {
  const { data, error } = await supabase.storage.from('doc-templates').download(path);
  if (error || !data) throw new Error(`Modèle inaccessible : ${error?.message ?? path}`);
  return new Uint8Array(await data.arrayBuffer());
}

/** Document rempli, converti en PDF pour l'affichage (Word) ; un .odt est affiché tel quel. */
export async function renderDocument(version: DocTemplateVersion, doc: Pick<GeneratedDoc, 'ref' | 'title' | 'values' | 'created_by_name' | 'created_at'>,
  bytes?: Uint8Array): Promise<FilledFile> {
  const [tpl, font, pdfText] = await Promise.all([bytes ?? loadTemplateBytes(version.path), loadHandFont(), version.format === 'pdf' ? loadPdfText() : null]);
  const out = await buildGeneratedFile(version, doc, tpl, { handFont: font, pdfText });
  if (out.format !== 'docx') return out;
  const { docxToPdf } = await import('@/lib/docxToPdf');
  return { bytes: await docxToPdf(out.bytes), format: 'pdf', mime: 'application/pdf', fileName: out.fileName.replace(/\.docx$/, '.pdf') };
}

export function FileView({ job }: { job: () => Promise<FilledFile> }) {
  const [out, setOut] = useState<FilledFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let off = false;
    setOut(null); setError(null);
    job().then((r) => { if (!off) setOut(r); }).catch((e: Error) => { if (!off) setError(e.message); });
    return () => { off = true; };
  }, [job]);
  if (error) return <Alert tone="danger">Génération du document impossible : {error}</Alert>;
  if (!out) return <Spinner label="Préparation du document…" />;
  if (out.format === 'pdf') return <PdfViewer bytes={out.bytes} fileName={out.fileName} />;
  return <OfficeViewer bytes={out.bytes} format={out.format} mime={out.mime} fileName={out.fileName} />;
}
