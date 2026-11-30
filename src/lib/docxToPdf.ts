import { PDFDocument } from 'pdf-lib';
import { fixAnchoredImages } from '@/components/ui/OfficeViewer';

const A4 = { w: 595.28, h: 841.89 };

/** Débuts de page : un fond ou un cadre pleine page est ancré en haut de chaque
 *  page Word. Sans cadre, découpe en hauteur A4. */
export function pageCuts(totalHeight: number, width: number, anchorTops: number[]): number[] {
  const pageH = width * (A4.h / A4.w);
  const tops = [...new Set(anchorTops.map((t) => Math.max(0, Math.round(t))))].sort((a, b) => a - b).filter((t) => t < totalHeight - 20);
  if (tops.length === 0 || tops[0]! > 40) tops.unshift(0); else tops[0] = 0;
  const cuts: number[] = [];
  tops.forEach((t, i) => {
    const end = tops[i + 1] ?? totalHeight;
    // Une « page » sans cadre plus longue qu'une page A4 est découpée.
    if (anchorTops.length === 0) for (let y = t; y < end; y += pageH) cuts.push(y);
    else cuts.push(t);
  });
  return cuts;
}

/** Convertit un document Word en PDF dans le navigateur : mise en page de
 *  l'aperçu (polices du site, signature manuscrite, cadres) photographiée en
 *  haute définition, une page Word par page A4. */
export async function docxToPdf(bytes: Uint8Array): Promise<Uint8Array> {
  const [{ renderAsync }, { default: html2canvas }] = await Promise.all([import('docx-preview'), import('html2canvas')]);
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = 'position:fixed;left:-20000px;top:0;width:1000px;background:#fff;pointer-events:none;';
  document.body.appendChild(host);
  try {
    await renderAsync(new Blob([bytes as BlobPart]), host, undefined, { inWrapper: true, ignoreLastRenderedPageBreak: true, useBase64URL: true, renderComments: false });
    fixAnchoredImages(host);
    await document.fonts.ready;
    await Promise.all([...host.querySelectorAll('img')].map((img) => (img.complete ? null : new Promise((r) => { img.onload = img.onerror = r; }))));
    const sections = [...host.querySelectorAll<HTMLElement>('section.docx')];
    if (!sections.length) throw new Error('Document vide');
    const pdf = await PDFDocument.create();
    for (const sec of sections) {
      sec.style.margin = '0'; sec.style.boxShadow = 'none';
      const width = sec.getBoundingClientRect().width;
      const pageH = width * (A4.h / A4.w);
      const frames = [...sec.querySelectorAll('img')].filter((i) => { const r = i.getBoundingClientRect(); return r.width > width * 0.8 && r.height > width; });
      // Chaque cadre pleine page commence exactement en haut d'une page A4 : on
      // allonge la page précédente si son texte est plus court que dans Word.
      frames.forEach((img, i) => {
        if (i === 0) return;
        const para = img.closest('p') ?? img.parentElement?.parentElement;
        if (!para) return;
        const gap = i * pageH - (img.getBoundingClientRect().top - sec.getBoundingClientRect().top);
        if (gap > 0) (para as HTMLElement).style.marginTop = `${(parseFloat(getComputedStyle(para).marginTop) || 0) + gap}px`;
      });
      // Dernière page : complétée jusqu'à une page entière (cadre complet).
      const top0 = sec.getBoundingClientRect().top;
      const lastStart = frames.length ? frames[frames.length - 1]!.getBoundingClientRect().top - top0 : Math.floor(sec.getBoundingClientRect().height / pageH) * pageH;
      const missing = lastStart + pageH - sec.getBoundingClientRect().height;
      if (missing > 1) { const pad = document.createElement('div'); pad.style.height = `${missing}px`; sec.appendChild(pad); }
      const box = sec.getBoundingClientRect();
      const anchors = frames.map((i) => i.getBoundingClientRect().top - box.top);
      const cuts = pageCuts(box.height, box.width, anchors);
      // Résolution : ×2, limitée pour les téléphones (taille maximale d'un canvas).
      const scale = Math.min(2, Math.sqrt(14_000_000 / (box.width * box.height)));
      const full = await html2canvas(sec, { scale, backgroundColor: '#ffffff', logging: false, useCORS: true });
      for (let i = 0; i < cuts.length; i++) {
        const top = cuts[i]!;
        const h = Math.min((cuts[i + 1] ?? box.height) - top, Math.max(pageH, (cuts[i + 1] ?? box.height) - top));
        const c = document.createElement('canvas');
        c.width = Math.round(box.width * scale); c.height = Math.round(h * scale);
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(full, 0, Math.round(top * scale), c.width, c.height, 0, 0, c.width, c.height);
        const jpg = await pdf.embedJpg(c.toDataURL('image/jpeg', 0.9));
        // Mise à l'échelle sur la largeur A4 ; une page plus longue est réduite pour tenir.
        const k = Math.min(A4.w / box.width, A4.h / h);
        const w = box.width * k, hh = h * k;
        pdf.addPage([A4.w, A4.h]).drawImage(jpg, { x: (A4.w - w) / 2, y: A4.h - hh, width: w, height: hh });
      }
    }
    return await pdf.save();
  } finally {
    host.remove();
  }
}
