import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Download } from 'lucide-react';
import { strFromU8, unzipSync } from 'fflate';
import { Button } from './Button';
import { Alert } from './Feedback';
import { Spinner } from './Spinner';

export function downloadBytes(bytes: Uint8Array, mime: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
  const a = document.createElement('a'); a.href = url; a.download = fileName; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lecture dans la page d'un document Word (.docx) ou OpenDocument (.odt). */
export function OfficeViewer({ bytes, format, mime, fileName }: { bytes: Uint8Array; format: 'docx' | 'odt'; mime: string; fileName: string }) {
  return (
    <div className="min-w-0 max-w-full overflow-hidden rounded-lg border border-border">
      <div className="flex items-center gap-2 border-b border-border bg-surface-2 px-3 py-2">
        <span className="text-xs text-muted">{format === 'docx' ? 'Document Word' : 'Document OpenDocument'} — aperçu fidèle au contenu, la mise en page exacte est celle du fichier téléchargé.</span>
        <Button size="sm" variant="secondary" className="ml-auto" onClick={() => downloadBytes(bytes, mime, fileName)}><Download /> Télécharger</Button>
      </div>
      <div className="max-h-[75vh] overflow-auto bg-surface-2 p-4">
        {format === 'docx' ? <DocxView bytes={bytes} /> : <OdtView bytes={bytes} />}
      </div>
    </div>
  );
}

/** Images « derrière le texte » (cadres, fonds de page) : l'aperçu les plaçait
 *  par-dessus le texte et décalées de la marge. On les remet sous le texte,
 *  calées sur le bord de la page comme dans Word. */
export function fixAnchoredImages(root: HTMLElement) {
  // Le style de base du site limite les images à la largeur de leur conteneur (0 pour une image ancrée).
  root.querySelectorAll<HTMLElement>('section.docx img').forEach((img) => { img.style.maxWidth = 'none'; });
  root.querySelectorAll<HTMLElement>('section.docx').forEach((sec) => { sec.style.position = 'relative'; sec.style.zIndex = '0'; sec.style.overflow = 'hidden'; });
  root.querySelectorAll<HTMLElement>('div').forEach((d) => {
    const img = d.querySelector<HTMLElement>(':scope > img');
    if (!img || d.style.width !== '0px' || d.style.height !== '0px') return;
    const sec = d.closest('section');
    const left = (parseFloat(d.style.left) || 0) * 96 / 72;
    if (sec && img.getBoundingClientRect().width > sec.getBoundingClientRect().width * 0.8) {
      d.style.left = `${sec.getBoundingClientRect().left - d.getBoundingClientRect().left + 2 * left}px`;
    }
    d.style.zIndex = '-1';
  });
}

function DocxView({ bytes }: { bytes: Uint8Array }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ loading: boolean; error: string | null }>({ loading: true, error: null });
  useEffect(() => {
    let off = false;
    (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        const el = host.current;
        if (!el || off) return;
        el.innerHTML = '';
        await renderAsync(new Blob([bytes]), el, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true, useBase64URL: true, renderComments: false });
        fixAnchoredImages(el);
        // Aucun lien actif issu du fichier (javascript:, data:…).
        el.querySelectorAll('a').forEach((a) => { if (!/^https?:/i.test(a.getAttribute('href') ?? '')) a.removeAttribute('href'); a.setAttribute('rel', 'noopener noreferrer'); a.setAttribute('target', '_blank'); });
        if (!off) setState({ loading: false, error: null });
      } catch (e) { if (!off) setState({ loading: false, error: `Affichage impossible : ${(e as Error).message}` }); }
    })();
    return () => { off = true; };
  }, [bytes]);
  return <>
    {state.loading && <Spinner label="Préparation du document…" />}
    {state.error && <Alert tone="danger">{state.error}</Alert>}
    <div ref={host} className="docx-host text-slate-900" />
  </>;
}

// -----------------------------------------------------------------------------
// OpenDocument : rendu par éléments React (aucun HTML injecté).
// -----------------------------------------------------------------------------
const NS_TEXT = 'urn:oasis:names:tc:opendocument:xmlns:text:1.0';
const NS_STYLE = 'urn:oasis:names:tc:opendocument:xmlns:style:1.0';
const NS_FO = 'urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0';
const NS_TABLE = 'urn:oasis:names:tc:opendocument:xmlns:table:1.0';

function styleMap(docs: Document[]): Map<string, CSSProperties> {
  const map = new Map<string, CSSProperties>();
  for (const d of docs) for (const s of Array.from(d.getElementsByTagNameNS(NS_STYLE, 'style'))) {
    const css: CSSProperties = {};
    const parent = s.getAttributeNS(NS_STYLE, 'parent-style-name');
    if (parent && map.has(parent)) Object.assign(css, map.get(parent));
    for (const p of Array.from(s.children)) {
      if (p.getAttributeNS(NS_FO, 'font-weight') === 'bold') css.fontWeight = 700;
      if (p.getAttributeNS(NS_FO, 'font-style') === 'italic') css.fontStyle = 'italic';
      const ul = p.getAttributeNS(NS_STYLE, 'text-underline-style'); if (ul && ul !== 'none') css.textDecoration = 'underline';
      const align = p.getAttributeNS(NS_FO, 'text-align');
      if (align) css.textAlign = (({ start: 'left', end: 'right', justify: 'justify', center: 'center', left: 'left', right: 'right' }) as Record<string, CSSProperties['textAlign']>)[align];
      const size = p.getAttributeNS(NS_FO, 'font-size'); if (size && /^[\d.]+pt$/.test(size)) css.fontSize = size;
      const color = p.getAttributeNS(NS_FO, 'color'); if (color && /^#[0-9a-f]{6}$/i.test(color)) css.color = color;
      const mt = p.getAttributeNS(NS_FO, 'margin-top'); if (mt && /^[\d.]+(cm|mm|in|pt)$/.test(mt)) css.marginTop = mt;
      const mb = p.getAttributeNS(NS_FO, 'margin-bottom'); if (mb && /^[\d.]+(cm|mm|in|pt)$/.test(mb)) css.marginBottom = mb;
    }
    map.set(s.getAttributeNS(NS_STYLE, 'name') ?? '', css);
  }
  return map;
}

function renderNode(n: Node, styles: Map<string, CSSProperties>, key: string): ReactNode {
  if (n.nodeType === Node.TEXT_NODE) return n.textContent;
  if (n.nodeType !== Node.ELEMENT_NODE) return null;
  const el = n as Element;
  const kids = () => Array.from(el.childNodes).map((c, i) => renderNode(c, styles, `${key}.${i}`));
  const st = styles.get(el.getAttributeNS(NS_TEXT, 'style-name') ?? el.getAttributeNS(NS_TABLE, 'style-name') ?? '') ?? {};
  if (el.namespaceURI === NS_TEXT) {
    switch (el.localName) {
      case 'h': return <p key={key} style={{ fontWeight: 700, fontSize: '1.15em', margin: '0.8em 0 0.3em', ...st }}>{kids()}</p>;
      case 'p': return <p key={key} style={{ margin: '0 0 0.35em', minHeight: '1em', ...st }}>{kids()}</p>;
      case 'span': return <span key={key} style={st}>{kids()}</span>;
      case 'a': return <span key={key} className="underline">{kids()}</span>;
      case 'line-break': return <br key={key} />;
      case 'tab': return <span key={key}>{' '}</span>;
      case 's': return <span key={key}>{' '.repeat(Math.min(Number(el.getAttributeNS(NS_TEXT, 'c') ?? 1) || 1, 50))}</span>;
      case 'list': return <ul key={key} className="list-disc pl-6">{kids()}</ul>;
      case 'list-item': return <li key={key}>{kids()}</li>;
      case 'sequence-decls': case 'tracked-changes': case 'note': return null;
      default: return <span key={key}>{kids()}</span>;
    }
  }
  if (el.namespaceURI === NS_TABLE) {
    switch (el.localName) {
      case 'table': return <table key={key} className="my-2 w-full border-collapse"><tbody>{Array.from(el.getElementsByTagNameNS(NS_TABLE, 'table-row')).map((r, i) => renderNode(r, styles, `${key}.r${i}`))}</tbody></table>;
      case 'table-row': return <tr key={key}>{kids()}</tr>;
      case 'table-cell': return <td key={key} className="border border-slate-300 p-1 align-top" colSpan={Number(el.getAttributeNS(NS_TABLE, 'number-columns-spanned') ?? 1) || 1}>{kids()}</td>;
      case 'table-column': case 'table-columns': case 'table-header-rows': return null;
      default: return null;
    }
  }
  return <span key={key}>{kids()}</span>;
}

function OdtView({ bytes }: { bytes: Uint8Array }) {
  const [out, setOut] = useState<{ body: ReactNode; error?: never } | { error: string; body?: never } | null>(null);
  useEffect(() => {
    try {
      const files = unzipSync(bytes);
      const parse = (name: string) => (files[name] ? new DOMParser().parseFromString(strFromU8(files[name]!), 'application/xml') : null);
      const content = parse('content.xml');
      if (!content) throw new Error('content.xml absent');
      const styles = styleMap([parse('styles.xml'), content].filter((d): d is Document => !!d));
      const text = content.getElementsByTagNameNS('urn:oasis:names:tc:opendocument:xmlns:office:1.0', 'text')[0];
      setOut({ body: text ? Array.from(text.childNodes).map((c, i) => renderNode(c, styles, String(i))) : null });
    } catch (e) { setOut({ error: `Affichage impossible : ${(e as Error).message}` }); }
  }, [bytes]);
  if (!out) return <Spinner label="Préparation du document…" />;
  if (out.error) return <Alert tone="danger">{out.error}</Alert>;
  return <article className="mx-auto max-w-[210mm] bg-white p-10 text-[13px] leading-relaxed text-slate-900 shadow-card">{out.body}</article>;
}
