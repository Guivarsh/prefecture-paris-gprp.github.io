// Carte professionnelle (image PNG) : logos, photo, nom, prénom, grade, poste,
// matricule et date de prise de fonctions ; textes réglables.
import { frDate } from '@shared/dates.ts';
import { asset, loadImage, type SignatureSettings } from './render';

export interface CardPerson { nom: string; prenom: string; grade: string; poste: string; matricule: string; depuis: string | null; photo: string | null }
export const CARD = { w: 640, h: 400, r: 18 };
const NAVY = '#152a63', RED = '#c8102e', INK = '#111827', MUTED = '#4b5563';

/** Partie utile d'une photo : sans bords blancs ou transparents ; une photo
 *  ronde (coins vides) est recadrée à l'intérieur du cercle pour remplir le cadre. */
export function photoSource(img: CanvasImageSource & { width: number; height: number }): { sx: number; sy: number; sw: number; sh: number } {
  const full = { sx: 0, sy: 0, sw: img.width, sh: img.height };
  try {
    const n = 64;
    const c = document.createElement('canvas'); c.width = n; c.height = n;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return full;
    ctx.drawImage(img, 0, 0, n, n);
    const d = ctx.getImageData(0, 0, n, n).data;
    const empty = (x: number, y: number) => { const i = (y * n + x) * 4; return d[i + 3]! < 40 || (d[i]! > 235 && d[i + 1]! > 235 && d[i + 2]! > 235); };
    let x0 = n, y0 = n, x1 = -1, y1 = -1;
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (!empty(x, y)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 < 0) return full;
    let bx = x0, by = y0, bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    // Coins vides dans la zone utile : photo ronde → carré inscrit dans le cercle.
    const inset = Math.max(1, Math.round(Math.min(bw, bh) * 0.06));
    const corners = [[bx + inset, by + inset], [bx + bw - 1 - inset, by + inset], [bx + inset, by + bh - 1 - inset], [bx + bw - 1 - inset, by + bh - 1 - inset]];
    if (corners.filter(([x, y]) => empty(x!, y!)).length >= 3) {
      const side = Math.min(bw, bh) * 0.74;
      bx = bx + (bw - side) / 2; by = by + (bh - side) * 0.3; bw = side; bh = side;
    }
    const kx = img.width / n, ky = img.height / n;
    return { sx: bx * kx, sy: by * ky, sw: bw * kx, sh: bh * ky };
  } catch { return full; } // image d'une autre origine sans autorisation : telle quelle
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

export async function renderCard(p: CardPerson, s: SignatureSettings, scale = 2): Promise<HTMLCanvasElement> {
  await Promise.all(['400 12px Inter', '600 12px Inter', '700 12px Inter', '800 22px Inter', '700 14px "JetBrains Mono"'].map((f) => document.fonts?.load(f).catch(() => undefined)));
  const [rf, gp, photo] = await Promise.all([loadImage(asset(s.logoHaut, 'logo-rf.png')), loadImage(asset(s.logoBas, 'logo-gp.png')), loadImage(p.photo)]);
  const c = document.createElement('canvas');
  c.width = CARD.w * scale; c.height = CARD.h * scale;
  const ctx = c.getContext('2d')!;
  ctx.scale(scale, scale); ctx.imageSmoothingQuality = 'high';
  const { w: W, h: H } = CARD;

  // Fond arrondi.
  roundRect(ctx, 0, 0, W, H, CARD.r); ctx.save(); ctx.clip();
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, W, 84);
  ctx.fillStyle = '#faf8f4'; ctx.fillRect(0, 84, W, H - 84);
  const contain = (img: HTMLImageElement | null, x: number, y: number, w: number, h: number, alpha = 1) => {
    if (!img) return;
    const k = Math.min(w / img.width, h / img.height);
    ctx.globalAlpha = alpha; ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k); ctx.globalAlpha = 1;
  };
  // Filigrane.
  contain(gp, 380, 120, 220, 220, 0.07);
  // En-tête.
  contain(rf, 20, 10, 100, 64);
  contain(gp, 556, 12, 62, 62);
  ctx.textAlign = 'center';
  const fit = (t: string, font: string, max: number) => { ctx.font = font; let size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)![1]!); while (ctx.measureText(t).width > max && size > 7) { size -= 0.5; ctx.font = font.replace(/\d+(?:\.\d+)?px/, `${size}px`); } };
  ctx.fillStyle = NAVY; fit(s.carteEntete, '700 10.5px Inter, Arial, sans-serif', 400); ctx.letterSpacing = '1.5px'; ctx.fillText(s.carteEntete, W / 2, 33);
  fit(s.carteTitre, '800 22px Inter, Arial, sans-serif', 400); ctx.letterSpacing = '1px'; ctx.fillText(s.carteTitre, W / 2, 61);
  ctx.letterSpacing = '0px'; ctx.textAlign = 'start';
  // Filets tricolores.
  const stripes = (y: number) => { ctx.fillStyle = NAVY; ctx.fillRect(0, y, W, 3); ctx.fillStyle = RED; ctx.fillRect(0, y + 4, W, 1.5); };
  stripes(84); stripes(H - 66);

  // Photo.
  const px = 28, py = 108, pw = 150, ph = 186;
  ctx.save(); roundRect(ctx, px, py, pw, ph, 9); ctx.clip();
  if (photo) {
    // La photo remplit tout le cadre (recadrée au centre, bords vides retirés).
    const src = photoSource(photo);
    const k = Math.max(pw / src.sw, ph / src.sh);
    const cw = pw / k, ch = ph / k;
    // Recadrage un peu vers le haut : le visage reste entier.
    ctx.drawImage(photo, src.sx + (src.sw - cw) / 2, src.sy + (src.sh - ch) * 0.25, cw, ch, px, py, pw, ph);
  }
  else {
    ctx.fillStyle = '#e8edfa'; ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = NAVY; ctx.font = '700 48px Inter, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(`${p.prenom[0] ?? ''}${p.nom[0] ?? ''}`.toUpperCase(), px + pw / 2, py + ph / 2); ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
  ctx.strokeStyle = '#9ca3af'; ctx.lineWidth = 1; roundRect(ctx, px, py, pw, ph, 9); ctx.stroke();

  // Champs.
  const label = (t: string, x: number, y: number) => { ctx.font = '700 7.5px Inter, Arial, sans-serif'; ctx.fillStyle = MUTED; ctx.letterSpacing = '1.2px'; ctx.fillText(t, x, y); ctx.letterSpacing = '0px'; };
  const value = (t: string, x: number, y: number, font: string, max: number, color = INK) => { ctx.fillStyle = color; fit(t || '—', font, max); ctx.fillText(t || '—', x, y); };
  const X = 200, maxW = 410;
  label('NOM', X, 120); value(p.nom.toUpperCase(), X, 145, '700 25px Inter, Arial, sans-serif', maxW);
  label('PRÉNOM', X, 160); value(p.prenom, X, 180, '600 17px Inter, Arial, sans-serif', maxW);
  label('GRADE', X, 197); value(p.grade, X, 215, '600 14.5px Inter, Arial, sans-serif', maxW);
  label('POSTE', X, 232); value(p.poste, X, 250, '600 14.5px Inter, Arial, sans-serif', maxW);
  label('MATRICULE', X, 269); value(p.matricule, X, 287, '700 14px "JetBrains Mono", monospace', 190);
  label('EN FONCTION DEPUIS', X + 212, 269); value(p.depuis ? frDate(p.depuis) : '', X + 212, 287, '700 14px "JetBrains Mono", monospace', 190);

  // Pied.
  ctx.fillStyle = NAVY; ctx.fillRect(0, H - 60, W, 60);
  ctx.fillStyle = '#ffffff'; fit(s.cartePied1, '600 9.5px Inter, Arial, sans-serif', 470); ctx.fillText(s.cartePied1, 28, H - 34);
  ctx.fillStyle = 'rgba(255,255,255,.85)'; fit(s.cartePied2, '400 8.5px Inter, Arial, sans-serif', 470); ctx.fillText(s.cartePied2, 28, H - 18);
  ctx.textAlign = 'end'; ctx.fillStyle = '#ffffff'; ctx.font = '700 11px "JetBrains Mono", monospace'; ctx.fillText(p.matricule, W - 26, H - 26); ctx.textAlign = 'start';
  ctx.restore();
  return c;
}
