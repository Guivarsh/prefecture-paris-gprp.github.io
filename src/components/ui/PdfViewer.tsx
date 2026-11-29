import { useEffect, useRef, useState } from 'react';
import { Download, Minus, Plus } from 'lucide-react';
import { Button } from './Button';
import { Alert } from './Feedback';
import { Spinner } from './Spinner';

/** Lecteur PDF intégré (pdf.js, chargé à la demande) : consultation dans la page,
 *  y compris sur mobile, sans téléchargement forcé. */
export function PdfViewer({ bytes, fileName }: { bytes: Uint8Array; fileName: string }) {
  const host = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [state, setState] = useState<{ loading: boolean; error: string | null; pages: number }>({ loading: true, error: null, pages: 0 });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const worker = (await import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url')).default;
        pdfjs.GlobalWorkerOptions.workerSrc = worker;
        const doc = await pdfjs.getDocument({ data: bytes.slice() }).promise;
        const el = host.current;
        if (!el || cancelled) return;
        el.innerHTML = '';
        const width = Math.min(el.clientWidth || 800, 900);
        for (let i = 1; i <= doc.numPages; i++) {
          const page = await doc.getPage(i);
          const base = page.getViewport({ scale: 1 });
          const scale = (width / base.width) * zoom;
          const vp = page.getViewport({ scale: scale * (window.devicePixelRatio || 1) });
          const canvas = document.createElement('canvas');
          canvas.width = vp.width; canvas.height = vp.height;
          canvas.style.width = `${vp.width / (window.devicePixelRatio || 1)}px`;
          canvas.className = 'mx-auto mb-4 block max-w-none rounded-sm bg-white shadow-card';
          canvas.setAttribute('aria-label', `Page ${i} sur ${doc.numPages}`);
          el.appendChild(canvas);
          await page.render({ canvasContext: canvas.getContext('2d')!, viewport: vp }).promise;
          if (cancelled) return;
        }
        setState({ loading: false, error: null, pages: doc.numPages });
      } catch (e) {
        if (!cancelled) setState({ loading: false, error: `Affichage du document impossible : ${(e as Error).message}`, pages: 0 });
      }
    })();
    return () => { cancelled = true; };
  }, [bytes, zoom]);

  const download = () => {
    const url = URL.createObjectURL(new Blob([bytes], { type: 'application/pdf' }));
    const a = document.createElement('a'); a.href = url; a.download = fileName; a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2">
        <Button size="sm" variant="ghost" aria-label="Réduire" onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}><Minus /></Button>
        <span className="tabular w-12 text-center text-xs text-muted">{Math.round(zoom * 100)} %</span>
        <Button size="sm" variant="ghost" aria-label="Agrandir" onClick={() => setZoom((z) => Math.min(2.5, z + 0.25))}><Plus /></Button>
        {state.pages > 0 && <span className="text-xs text-muted">{state.pages} page{state.pages > 1 ? 's' : ''}</span>}
        <Button size="sm" variant="secondary" className="ml-auto" onClick={download}><Download /> Télécharger</Button>
      </div>
      <div className="max-h-[75vh] overflow-auto bg-surface-2 p-4">
        {state.loading && <Spinner label="Préparation du document…" />}
        {state.error && <Alert tone="danger">{state.error}</Alert>}
        <div ref={host} />
      </div>
    </div>
  );
}
