import type { PdfTextReader } from '@shared/contractFile.ts';

type PdfJs = typeof import('pdfjs-dist');
let lib: Promise<PdfJs> | null = null;
/** pdf.js chargé à la demande (lecteur PDF, lecture des balises d'un modèle PDF). */
export function loadPdfjs(): Promise<PdfJs> {
  lib ??= (async () => {
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const worker = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
    pdfjs.GlobalWorkerOptions.workerSrc = worker;
    return pdfjs as unknown as PdfJs;
  })();
  return lib;
}

/** Lecture du texte d'un PDF (balises des modèles de contrat). */
export const loadPdfText = async (): Promise<PdfTextReader> => (await loadPdfjs()) as unknown as PdfTextReader;
