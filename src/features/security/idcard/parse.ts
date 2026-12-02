/**
 * Carte nationale d'identité du jeu : mise en page fixe.
 * Les zones sont exprimées en fractions du cadre de la carte (0 → 1).
 */
export type Zone = 'last_name' | 'first_name' | 'sex' | 'nationality' | 'birth_date' | 'height' | 'id_number';
export interface Rect { x: number; y: number; w: number; h: number }

const W = 882, H = 540;
const r = (x0: number, y0: number, x1: number, y1: number): Rect => ({ x: x0 / W, y: y0 / H, w: (x1 - x0) / W, h: (y1 - y0) / H });

export const CARD_RATIO = W / H;
export const ZONES: Record<Zone, Rect> = {
  last_name: r(318, 128, 760, 178),
  first_name: r(318, 212, 760, 258),
  sex: r(318, 288, 455, 330),
  nationality: r(460, 288, 645, 330),
  birth_date: r(645, 288, 882, 330),
  height: r(318, 362, 455, 405),
  id_number: r(460, 362, 800, 410),
};
export const PHOTO_ZONE: Rect = r(24, 118, 288, 470);

/** Caractères autorisés par zone (lecture plus fiable des chiffres). */
export const WHITELIST: Partial<Record<Zone, string>> = {
  birth_date: '0123456789 /.',
  height: '0123456789cm ',
  id_number: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  sex: 'MFX',
};

export interface IdCardFields {
  last_name: string; first_name: string; birth_date: string; sex: string; nationality: string; height_cm: string; id_number: string;
}

const letters = /[^A-Za-zÀ-ÖØ-öø-ÿ' -]/g;
const tidy = (s: string) => s.replace(/\s+/g, ' ').replace(/^[ '-]+|[ '-]+$/g, '');

export function parseName(raw: string) {
  return tidy(raw.replace(letters, ' ')).toUpperCase();
}

export function parseGivenNames(raw: string) {
  return tidy(raw.replace(/[,;]/g, ', ').replace(/[^A-Za-zÀ-ÖØ-öø-ÿ', -]/g, ' ')).replace(/ ,/g, ',').replace(/[, ]+$/, '');
}

export function parseSex(raw: string) {
  const m = raw.toUpperCase().match(/[MFX]/);
  return m ? m[0] : '';
}

export function parseNationality(raw: string) {
  return tidy(raw.replace(letters, ' '));
}

/** « 07 04 2000 » → « 2000-04-07 » (date valide et passée), sinon chaîne vide. */
export function parseBirthDate(raw: string, today = new Date()) {
  const d = raw.replace(/\D/g, '');
  if (d.length !== 8) return '';
  const dd = Number(d.slice(0, 2)), mm = Number(d.slice(2, 4)), yyyy = Number(d.slice(4));
  const dt = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (dt.getUTCFullYear() !== yyyy || dt.getUTCMonth() !== mm - 1 || dt.getUTCDate() !== dd) return '';
  if (yyyy < 1900 || dt.getTime() > today.getTime()) return '';
  return `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}`;
}

export function parseHeight(raw: string) {
  const m = raw.match(/\d{2,3}/);
  const n = m ? Number(m[0]) : NaN;
  return n >= 50 && n <= 250 ? String(n) : '';
}

export function parseIdNumber(raw: string) {
  return raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 30);
}

export const PARSERS: Record<Zone, (s: string) => string> = {
  last_name: parseName, first_name: parseGivenNames, sex: parseSex, nationality: parseNationality,
  birth_date: (s) => parseBirthDate(s), height: parseHeight, id_number: parseIdNumber,
};

/**
 * Repère la carte dans une capture : la plus grande zone claire (fond de la carte).
 * `light(x, y)` indique si le pixel est clair ; renvoie un cadre en fractions de l'image.
 */
export function detectCard(width: number, height: number, light: (x: number, y: number) => boolean): Rect {
  const rows: number[] = [], cols: number[] = new Array(width).fill(0);
  for (let y = 0; y < height; y++) {
    let n = 0;
    for (let x = 0; x < width; x++) if (light(x, y)) { n++; cols[x]!++; }
    rows.push(n / width);
  }
  const span = (arr: number[], min: number) => {
    const a = arr.findIndex((v) => v >= min); let b = arr.length - 1;
    while (b > a && arr[b]! < min) b--;
    return a < 0 ? null : [a, b + 1] as const;
  };
  const ys = span(rows, 0.35), xs = span(cols.map((c) => c / height), 0.35);
  if (!ys || !xs) return { x: 0, y: 0, w: 1, h: 1 };
  const f = { x: xs[0] / width, y: ys[0] / height, w: (xs[1] - xs[0]) / width, h: (ys[1] - ys[0]) / height };
  // Cadre trop petit ou sans rapport avec une carte : on garde toute l'image.
  if (f.w < 0.3 || f.h < 0.3) return { x: 0, y: 0, w: 1, h: 1 };
  return f;
}
