// Signature (bannière e-mail / Discord) dessinée dans le navigateur puis
// exportée en PNG : logos, nom, fonction, adresse, Discord, photo ronde.
import { supabase } from '@/lib/supabase';

export interface SignatureSettings {
  titre: string; lignes: string[]; couleur: string; domaine: string;
  afficherEmail: boolean; afficherDiscord: boolean; afficherBandeau: boolean;
  logoHaut: string | null; logoBas: string | null; bandeau: string | null;
  carteEntete: string; carteTitre: string; cartePied1: string; cartePied2: string;
}
export interface SignaturePerson { nom: string; fonction: string; email: string; discord: string; photo: string | null }

export const DEFAULT_SIGNATURE: SignatureSettings = {
  titre: 'Préfecture de Police',
  lignes: ['Préfecture de la région Île-de-France', 'Préfecture de la zone de défense et de sécurité de Paris'],
  couleur: '#1f3a8a', domaine: 'gouvgprp.fr', afficherEmail: true, afficherDiscord: true, afficherBandeau: true,
  logoHaut: null, logoBas: null, bandeau: null,
  carteEntete: 'PRÉFECTURE DE POLICE · GRAND PARIS', carteTitre: 'CARTE PROFESSIONNELLE',
  cartePied1: 'Carte strictement personnelle, propriété de la Préfecture de police.', cartePied2: 'À présenter à toute réquisition. À restituer à la fin des fonctions.',
};
export const withDefaults = (s: Partial<SignatureSettings> | null | undefined): SignatureSettings => ({ ...DEFAULT_SIGNATURE, ...(s ?? {}) });

const base = import.meta.env.BASE_URL;
export const brandingUrl = (p: string) => supabase.storage.from('branding').getPublicUrl(p).data.publicUrl;
export const asset = (custom: string | null, file: string) => (custom ? brandingUrl(custom) : `${base}signature/${file}`);

/** « mathys MARQUINA » → « Mathys Marquina » (traits d'union et apostrophes compris). */
export function displayName(first: string, last: string): string {
  const cap = (s: string) => s.toLowerCase().replace(/(^|[\s'’-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return `${cap(first.trim())} ${cap(last.trim())}`.trim();
}
/** Adresse par défaut : prenom.nom@domaine (sans accents ni espaces). */
export function defaultEmail(first: string, last: string, domain: string): string {
  const n = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return domain ? `${n(first)}.${n(last)}@${domain}` : '';
}

export function loadImage(src: string | null): Promise<HTMLImageElement | null> {
  if (!src) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export const SIZE = { w: 1012, h: 332 };

/** Dessine la signature ; `scale` 2 pour une image nette. */
export async function renderSignature(p: SignaturePerson, settings: SignatureSettings, scale = 2): Promise<HTMLCanvasElement> {
  await Promise.all(['400 15px Inter', '600 15px Inter', '700 20px Inter'].map((f) => document.fonts?.load(f).catch(() => undefined)));
  const [top, bottom, bar, discord, photo] = await Promise.all([
    loadImage(asset(settings.logoHaut, 'logo-rf.png')), loadImage(asset(settings.logoBas, 'logo-gp.png')),
    loadImage(asset(settings.bandeau, 'marianne.png')), loadImage(`${base}signature/discord.png`), loadImage(p.photo),
  ]);
  const c = document.createElement('canvas');
  c.width = SIZE.w * scale; c.height = SIZE.h * scale;
  const ctx = c.getContext('2d')!;
  ctx.scale(scale, scale);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, SIZE.w, SIZE.h);

  // Cadre des logos.
  const contain = (img: HTMLImageElement | null, x: number, y: number, w: number, h: number) => {
    if (!img) return;
    const k = Math.min(w / img.width, h / img.height);
    ctx.drawImage(img, x + (w - img.width * k) / 2, y + (h - img.height * k) / 2, img.width * k, img.height * k);
  };
  ctx.strokeStyle = '#111827'; ctx.lineWidth = 2;
  ctx.strokeRect(19, 41, 160, 220);
  ctx.beginPath(); ctx.moveTo(19, 139); ctx.lineTo(179, 139); ctx.stroke();
  contain(top, 24, 45, 150, 90);
  contain(bottom, 24, 143, 150, 114);

  // Textes (réduits si trop longs pour la place avant la photo).
  const maxW = 560;
  const text = (s: string, x: number, y: number, font: string, color: string) => {
    if (!s) return;
    ctx.font = font; ctx.fillStyle = color;
    let size = parseFloat(/(\d+(?:\.\d+)?)px/.exec(font)![1]!);
    while (ctx.measureText(s).width > maxW && size > 9) { size -= 0.5; ctx.font = font.replace(/\d+(?:\.\d+)?px/, `${size}px`); }
    ctx.fillText(s, x, y);
  };
  text(p.nom, 201, 67, '700 21px Inter, Arial, sans-serif', '#111827');
  text(p.fonction, 201, 91, '400 15.5px Inter, Arial, sans-serif', '#1f2937');
  if (settings.afficherEmail) text(p.email, 201, 109, '400 13px Inter, Arial, sans-serif', '#111827');
  text(settings.titre, 201, 185, '700 15.5px Inter, Arial, sans-serif', '#111827');
  settings.lignes.slice(0, 4).forEach((l, i) => text(l, 201, 206 + i * 21, '400 14px Inter, Arial, sans-serif', '#1f2937'));
  if (settings.afficherDiscord && p.discord) {
    const y = 206 + Math.max(2, settings.lignes.length) * 21 + 10;
    if (discord) ctx.drawImage(discord, 202, y - 14, 19, 19);
    text(p.discord, 228, y + 1, '400 11.5px Inter, Arial, sans-serif', '#374151');
  }

  // Photo ronde.
  const cx = 876, cy = 140, r = 97;
  ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.closePath(); ctx.clip();
  if (photo) {
    const k = Math.max((2 * r) / photo.width, (2 * r) / photo.height);
    ctx.drawImage(photo, cx - (photo.width * k) / 2, cy - (photo.height * k) / 2, photo.width * k, photo.height * k);
  } else {
    ctx.fillStyle = '#e8edfa'; ctx.fillRect(cx - r, cy - r, 2 * r, 2 * r);
    ctx.fillStyle = settings.couleur; ctx.font = '700 64px Inter, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.nom.split(/\s+/).filter(Boolean).map((w) => w[0]).slice(0, 2).join('').toUpperCase(), cx, cy + 2);
    ctx.textAlign = 'start'; ctx.textBaseline = 'alphabetic';
  }
  ctx.restore();
  ctx.strokeStyle = '#d1d5db'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();

  // Filet et bandeau Marianne.
  ctx.strokeStyle = settings.couleur; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(10, 281); ctx.lineTo(1002, 281); ctx.stroke();
  if (settings.afficherBandeau && bar) {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(462, 264, 88, 34);
    contain(bar, 465, 266, 82, 30);
  }
  return c;
}

export const canvasBlob = (c: HTMLCanvasElement) => new Promise<Blob>((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error('Image impossible'))), 'image/png'));
