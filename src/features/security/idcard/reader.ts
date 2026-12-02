import type { Worker } from 'tesseract.js';
import { detectCard, PARSERS, PHOTO_ZONE, WHITELIST, ZONES, type IdCardFields, type Rect, type Zone } from './parse';

/** Moteur de lecture chargé à la demande (CDN, versions figées). Rien n'est envoyé : la lecture se fait dans le navigateur. */
const CDN = {
  workerPath: 'https://cdn.jsdelivr.net/npm/tesseract.js@7.0.0/dist/worker.min.js',
  corePath: 'https://cdn.jsdelivr.net/npm/tesseract.js-core@7.0.0',
  langPath: 'https://cdn.jsdelivr.net/npm/@tesseract.js-data/fra@1.0.0/4.0.0_best_int',
};

export async function createReader(): Promise<Worker> {
  const { createWorker } = await import('tesseract.js');
  return createWorker('fra', 1, CDN);
}

export async function loadImage(file: Blob): Promise<HTMLCanvasElement> {
  const bmp = await createImageBitmap(file);
  const c = document.createElement('canvas');
  c.width = bmp.width; c.height = bmp.height;
  c.getContext('2d')!.drawImage(bmp, 0, 0);
  bmp.close();
  return c;
}

/** Cadre de la carte détecté sur une version réduite de l'image. */
export function findCard(src: HTMLCanvasElement): Rect {
  const w = Math.min(400, src.width), h = Math.round(src.height * w / src.width);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(src, 0, 0, w, h);
  const d = ctx.getImageData(0, 0, w, h).data;
  return detectCard(w, h, (x, y) => { const i = (y * w + x) * 4; return d[i]! > 200 && d[i + 1]! > 200 && d[i + 2]! > 200; });
}

function sub(card: Rect, z: Rect): Rect {
  return { x: card.x + z.x * card.w, y: card.y + z.y * card.h, w: z.w * card.w, h: z.h * card.h };
}

/** Découpe une zone, l'agrandit (≈ 3× la carte de référence), passe en niveaux de gris contrastés et ajoute une marge blanche. */
function zoneCanvas(src: HTMLCanvasElement, card: Rect, z: Rect): HTMLCanvasElement {
  const a = sub(card, z);
  const sx = a.x * src.width, sy = a.y * src.height, sw = a.w * src.width, sh = a.h * src.height;
  const scale = (3 * 882) / (card.w * src.width), pad = 20;
  const c = document.createElement('canvas');
  c.width = Math.round(sw * scale) + 2 * pad; c.height = Math.round(sh * scale) + 2 * pad;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, sx, sy, sw, sh, pad, pad, c.width - 2 * pad, c.height - 2 * pad);
  const img = ctx.getImageData(pad, pad, c.width - 2 * pad, c.height - 2 * pad), p = img.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < p.length; i += 4) { const g = 0.299 * p[i]! + 0.587 * p[i + 1]! + 0.114 * p[i + 2]!; p[i] = g; if (g < lo) lo = g; if (g > hi) hi = g; }
  const k = hi > lo ? 255 / (hi - lo) : 1;
  for (let i = 0; i < p.length; i += 4) { const g = (p[i]! - lo) * k; p[i] = p[i + 1] = p[i + 2] = g; }
  ctx.putImageData(img, pad, pad);
  return c;
}

/** Photo d'identité recadrée (JPEG, 300 px de large). */
export async function cropPhoto(src: HTMLCanvasElement, card: Rect): Promise<Blob> {
  const a = sub(card, PHOTO_ZONE);
  const sw = a.w * src.width, sh = a.h * src.height, w = 300, h = Math.round(sh * w / sw);
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, a.x * src.width, a.y * src.height, sw, sh, 0, 0, w, h);
  return new Promise((ok, ko) => c.toBlob((b) => (b ? ok(b) : ko(new Error('Photo illisible'))), 'image/jpeg', 0.85));
}

export interface ReadResult { fields: IdCardFields; doubtful: (keyof IdCardFields)[] }

const FIELD: Record<Zone, keyof IdCardFields> = {
  last_name: 'last_name', first_name: 'first_name', sex: 'sex', nationality: 'nationality', birth_date: 'birth_date', height: 'height_cm', id_number: 'id_number',
};

export async function readCard(worker: Worker, src: HTMLCanvasElement, card: Rect, onStep?: (done: number, total: number) => void): Promise<ReadResult> {
  const fields = { last_name: '', first_name: '', birth_date: '', sex: '', nationality: '', height_cm: '', id_number: '' } as IdCardFields;
  const doubtful: (keyof IdCardFields)[] = [];
  const zones = Object.keys(ZONES) as Zone[];
  let i = 0;
  for (const z of zones) {
    await worker.setParameters({ tessedit_pageseg_mode: '7' as never, tessedit_char_whitelist: WHITELIST[z] ?? '' });
    const r = await worker.recognize(zoneCanvas(src, card, ZONES[z]));
    const v = PARSERS[z](r.data.text);
    fields[FIELD[z]] = v;
    if (!v || r.data.confidence < 75) doubtful.push(FIELD[z]);
    onStep?.(++i, zones.length);
  }
  return { fields, doubtful };
}
