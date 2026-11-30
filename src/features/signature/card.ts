// Carte professionnelle (image PNG) : logos, photo, nom, prénom, grade, poste,
// matricule et date de prise de fonctions ; textes réglables.
import { frDate } from '@shared/dates.ts';
import { asset, loadImage, type SignatureSettings } from './render';

export interface CardPerson { nom: string; prenom: string; grade: string; poste: string; matricule: string; depuis: string | null; photo: string | null }
export const CARD = { w: 640, h: 400, r: 18 };
const NAVY = '#152a63', RED = '#c8102e', INK = '#111827', MUTED = '#4b5563';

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
  if (photo) { const k = Math.max(pw / photo.width, ph / photo.height); ctx.drawImage(photo, px + (pw - photo.width * k) / 2, py + (ph - photo.height * k) / 2, photo.width * k, photo.height * k); }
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
