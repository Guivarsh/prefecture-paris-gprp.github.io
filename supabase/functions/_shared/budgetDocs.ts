// Bulletins du budget (demande de moyens, décision budgétaire, état de paye)
// dessinés en SVG puis convertis en PNG (resvg). Même rendu pour Discord et
// pour l'archive du site : l'image produite est conservée telle quelle.

export interface Line { designation: string; quantite: number; prixUnitaire: number }
export interface DecisionLine extends Line { quantiteDemandee: number; prixDemande: number; motif: string | null }
export interface RequestDoc {
  ref: string; service: string; requester: string; object: string; nature: string; urgency: 'normale' | 'prioritaire' | 'urgente';
  justification: string | null; lines: Line[]; amount: number; period: string; receivedAt: string; status: string;
  decisionLines: DecisionLine[] | null; amountGranted: number | null; comment: string | null; decidedAt: string | null; decidedBy: string | null; envelope: string | null;
}
export interface PayDoc {
  ref: string; period: string; service: string; agentsCount: number; total: number; primes: number; envelopeBefore: number; envelopeAfter: number;
  paidAt: string; paidBy: string | null;
  lines: { nom: string; detail: string | null; heures: number | null; taux: number | null; prime: number; verse: number }[];
}
export type BudgetDocKind = 'demande' | 'decision' | 'etat_paye';

const C = { ink: '#14202b', muted: '#4b5a66', soft: '#d8dde1', paper: '#faf8f4', border: '#c9cfd4', blue: '#3f6aa8', green: '#2f7d55', red: '#b3261e', orange: '#c2410c' };
const SANS = 'Inter';
const MONO = 'JetBrains Mono';

export const esc = (s: unknown) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const nbsp = (s: string) => s.replace(/[  ]/g, ' ');
export const euro = (n: number) => `${nbsp(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n))} €`;
const longDate = (iso: string | null) => (iso ? new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Europe/Paris' }).format(new Date(iso)) : '—');
const monthLabel = (p: string) => {
  const m = /^(\d{4})-(\d{2})$/.exec(p);
  return m ? new Intl.DateTimeFormat('fr-FR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1], +m[2] - 1, 15))) : p;
};
export function weekLabel(p: string): string {
  const m = /^(\d{4})-S(\d{2})$/.exec(p);
  if (!m) return p;
  const jan4 = new Date(Date.UTC(+m[1], 0, 4));
  const mon = new Date(jan4); mon.setUTCDate(jan4.getUTCDate() - ((jan4.getUTCDay() || 7) - 1) + (+m[2] - 1) * 7);
  const sun = new Date(mon); sun.setUTCDate(mon.getUTCDate() + 6);
  const f = new Intl.DateTimeFormat('fr-FR', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  return `Semaine ${+m[2]} · ${f.format(mon)} – ${f.format(sun)}`;
}
const hours = (h: number | null) => (h == null ? '—' : `${Math.floor(h)} h ${String(Math.round((h - Math.floor(h)) * 60)).padStart(2, '0')}`);
const NATURE: Record<string, string> = { equipement: 'Équipement & moyens', vehicule: 'Véhicules', salaires: 'Salaires', autre: 'Autre' };
const URGENCY: Record<string, string> = { normale: 'Normale', prioritaire: 'Prioritaire', urgente: 'Urgente' };

/** Découpe approximative d'un texte en lignes (largeur moyenne d'un caractère ≈ 0,53 × taille). */
export function wrapText(text: string, size: number, width: number, ratio = 0.53): string[] {
  const max = Math.max(8, Math.floor(width / (size * ratio)));
  const out: string[] = [];
  for (const para of String(text).split('\n')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const t = line ? `${line} ${word}` : word;
      if (t.length <= max) line = t; else { if (line) out.push(line); line = word.length > max ? word.slice(0, max) : word; }
    }
    out.push(line);
  }
  return out;
}

type El = string;
const text = (x: number, y: number, s: string, o: { size?: number; weight?: number; fill?: string; mono?: boolean; anchor?: 'start' | 'end' | 'middle'; spacing?: number } = {}): El =>
  `<text x="${x}" y="${y}" font-family="${o.mono ? MONO : SANS}" font-size="${o.size ?? 16}" font-weight="${o.weight ?? 400}" fill="${o.fill ?? C.ink}"${o.anchor ? ` text-anchor="${o.anchor}"` : ''}${o.spacing ? ` letter-spacing="${o.spacing}"` : ''}>${esc(s)}</text>`;
const rule = (x1: number, y: number, x2: number, w = 1, color = C.soft): El => `<line x1="${x1}" y1="${y}" x2="${x2}" y2="${y}" stroke="${color}" stroke-width="${w}"/>`;

function emblem(cx: number, cy: number, r: number): El {
  const s = r / 50;
  return `<g>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff" stroke="${C.ink}" stroke-width="${2 * s}"/>
    <circle cx="${cx}" cy="${cy}" r="${r - 5 * s}" fill="none" stroke="${C.ink}" stroke-width="${0.8 * s}"/>
    <path d="M ${cx - 24 * s} ${cy - 30 * s} h ${48 * s} v ${26 * s} q 0 ${20 * s} ${-24 * s} ${30 * s} q ${-24 * s} ${-10 * s} ${-24 * s} ${-30 * s} z" fill="#1e3a8a"/>
    <path d="M ${cx - 8 * s} ${cy - 30 * s} h ${16 * s} v ${44 * s} q ${-8 * s} ${8 * s} ${-16 * s} ${10 * s} z" fill="#fff"/>
    <path d="M ${cx + 8 * s} ${cy - 30 * s} h ${16 * s} v ${26 * s} q 0 ${20 * s} ${-16 * s} ${26 * s} z" fill="#dc2626"/>
    <line x1="${cx - 26 * s}" y1="${cy + 27 * s}" x2="${cx - 4 * s}" y2="${cy + 27 * s}" stroke="#3f6aa8" stroke-width="${2 * s}"/>
    <line x1="${cx + 4 * s}" y1="${cy + 27 * s}" x2="${cx + 26 * s}" y2="${cy + 27 * s}" stroke="#dc2626" stroke-width="${2 * s}"/>
    ${text(cx, cy + 37 * s, 'GRAND PARIS', { size: 6.2 * s, weight: 600, anchor: 'middle', spacing: 0.4 * s })}
  </g>`;
}

function stamp(cx: number, cy: number, label: string, color: string, size = 44): El {
  const w = label.length * size * 0.82 + 60;
  const h = size + 46;
  return `<g transform="translate(${cx} ${cy}) rotate(-7)" opacity="0.92">
    <rect x="${-w / 2}" y="${-h / 2}" width="${w}" height="${h}" fill="none" stroke="${color}" stroke-width="5"/>
    <rect x="${-w / 2 + 9}" y="${-h / 2 + 9}" width="${w - 18}" height="${h - 18}" fill="none" stroke="${color}" stroke-width="2"/>
    ${text(0, size * 0.36, label, { size, weight: 800, fill: color, anchor: 'middle', spacing: size * 0.14 })}
  </g>`;
}

function frame(width: number, height: number, body: El[]): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <rect width="${width}" height="${height}" fill="${C.paper}"/>
  <rect x="24" y="24" width="${width - 48}" height="${height - 48}" fill="${C.paper}" stroke="${C.border}" stroke-width="1.5"/>
  ${body.join('\n')}
</svg>`;
}

function header(width: number, title: string, ref: string, dateLine: string, M: number): { els: El[]; y: number } {
  const els: El[] = [];
  els.push(emblem(M + 38, 100, 38));
  els.push(text(M + 96, 82, 'PRÉFECTURE DE POLICE · IMPÔTS ET COTISATIONS', { size: 13, weight: 600, fill: C.muted, spacing: 2 }));
  els.push(text(M + 94, 128, title, { size: title.length > 18 ? 38 : 42, weight: 800 }));
  els.push(text(width - M, 82, `N° ${ref}`, { size: 17, weight: 700, mono: true, anchor: 'end' }));
  els.push(text(width - M, 108, dateLine, { size: 13, fill: C.muted, anchor: 'end' }));
  els.push(rule(M, 168, width - M, 3, C.ink));
  return { els, y: 168 };
}

function field(x: number, y: number, label: string, value: string, width: number): { els: El[]; h: number } {
  const lines = wrapText(value || '—', 17, width);
  const els = [text(x, y, label.toUpperCase(), { size: 11.5, weight: 700, fill: C.muted, spacing: 1.8 })];
  lines.forEach((l, i) => els.push(text(x, y + 28 + i * 22, l, { size: 17 })));
  return { els, h: 28 + (lines.length - 1) * 22 + 24 };
}

/** Demande de moyens (tampon « REÇUE ») ou décision budgétaire. */
export function requestSvg(d: RequestDoc, kind: 'demande' | 'decision'): string {
  const W = 1000, M = 64, inner = W - 2 * M;
  const decision = kind === 'decision';
  const { els, y: y0 } = header(W, decision ? 'DÉCISION BUDGÉTAIRE' : 'DEMANDE DE MOYENS', d.ref,
    decision ? `Émise le ${longDate(d.decidedAt)}` : `Reçue le ${longDate(d.receivedAt)}`, M);
  let y = y0 + 44;
  const half = inner / 2;
  const budget = `${d.envelope ? `Enveloppe ${d.envelope} ${d.service}` : `Enveloppe ${d.service}`} · ${monthLabel(d.period)}`;
  const f1 = field(M, y, 'Service', d.service, half - 20), f2 = field(M + half, y, 'Demandeur', d.requester, half - 20);
  els.push(...f1.els, ...f2.els); y += Math.max(f1.h, f2.h) + 18;
  const f3 = field(M, y, 'Objet', d.object, half - 20), f4 = field(M + half, y, 'Budget', budget, half - 20);
  els.push(...f3.els, ...f4.els); y += Math.max(f3.h, f4.h) + 26;

  els.push(text(M, y, decision ? 'ARTICLES' : 'ARTICLES DEMANDÉS', { size: 11.5, weight: 700, fill: C.muted, spacing: 1.8 })); y += 34;
  const cols = decision ? [M + inner * 0.45, M + inner * 0.65, W - M] : [M + inner * 0.62, M + inner * 0.82, W - M];
  if (decision) {
    els.push(text(M, y, 'Article', { size: 14, weight: 600, fill: C.muted }), text(cols[0]!, y, 'Demandé', { size: 14, weight: 600, fill: C.muted }),
      text(cols[1]!, y, 'Accordé', { size: 14, weight: 600, fill: C.muted }), text(cols[2]!, y, 'Montant', { size: 14, weight: 600, fill: C.muted, anchor: 'end' }));
  } else {
    els.push(text(M, y, 'Article', { size: 14, weight: 600, fill: C.muted }), text(cols[0]!, y, 'Quantité', { size: 14, weight: 600, fill: C.muted, anchor: 'end' }),
      text(cols[1]!, y, 'Prix à l’unité', { size: 14, weight: 600, fill: C.muted, anchor: 'end' }), text(cols[2]!, y, 'Total', { size: 14, weight: 600, fill: C.muted, anchor: 'end' }));
  }
  y += 16; els.push(rule(M, y, W - M));
  const rows = decision && d.decisionLines ? d.decisionLines : d.lines.map((l) => ({ ...l, quantiteDemandee: l.quantite, prixDemande: l.prixUnitaire, motif: null }));
  for (const l of rows) {
    y += 34;
    els.push(text(M, y, l.designation.slice(0, decision ? 34 : 48), { size: 16, weight: 600 }));
    if (decision) {
      const dl = l as DecisionLine;
      const changed = dl.quantite !== dl.quantiteDemandee || dl.prixUnitaire !== dl.prixDemande;
      els.push(text(cols[0]!, y, `${dl.quantiteDemandee} × ${euro(dl.prixDemande)}`, { size: 15, mono: true }));
      els.push(text(cols[1]!, y, dl.quantite === 0 ? 'refusé' : `${dl.quantite} × ${euro(dl.prixUnitaire)}`, { size: 15, mono: true, fill: dl.quantite === 0 ? C.red : changed ? C.orange : C.ink }));
      els.push(text(cols[2]!, y, euro(dl.quantite * dl.prixUnitaire), { size: 15, mono: true, anchor: 'end' }));
      if (dl.motif) { y += 20; els.push(text(M + 14, y, `↳ ${dl.motif}`.slice(0, 90), { size: 13, fill: C.muted })); }
    } else {
      els.push(text(cols[0]!, y, String(l.quantite), { size: 15, mono: true, anchor: 'end' }), text(cols[1]!, y, euro(l.prixUnitaire), { size: 15, mono: true, anchor: 'end' }),
        text(cols[2]!, y, euro(l.quantite * l.prixUnitaire), { size: 15, mono: true, anchor: 'end' }));
    }
    y += 14; els.push(rule(M, y, W - M));
  }
  y += 22;
  const kv = (k: string, v: string, color = C.ink) => { y += 34; els.push(text(M, y, k, { size: 16, fill: C.muted }), text(W - M, y, v, { size: 16, mono: true, anchor: 'end', fill: color })); y += 14; els.push(rule(M, y, W - M)); };
  if (decision) { kv('Montant demandé', euro(d.amount)); kv('Reçue le', longDate(d.receivedAt)); }
  else { kv('Nature', NATURE[d.nature] ?? d.nature); kv('Urgence', URGENCY[d.urgency] ?? d.urgency, d.urgency === 'urgente' ? C.red : d.urgency === 'prioritaire' ? C.orange : C.ink); }

  y += 34;
  const boxH = 96;
  els.push(`<rect x="${M}" y="${y}" width="${inner}" height="${boxH}" fill="none" stroke="${C.ink}" stroke-width="2.5"/>`);
  const granted = d.amountGranted ?? 0;
  const st = !decision ? { l: 'REÇUE', c: C.blue } : d.status === 'refusee' ? { l: 'REFUSÉ', c: C.red } : d.status === 'partielle' ? { l: 'PARTIEL', c: C.orange } : { l: 'ACCORDÉ', c: C.green };
  els.push(text(M + 24, y + boxH / 2 + 7, decision ? 'Crédits accordés' : 'Montant demandé', { size: 19, weight: 700 }));
  els.push(stamp(W / 2, y + boxH / 2, st.l, st.c, 38));
  els.push(text(W - M - 24, y + boxH / 2 + 14, euro(decision ? granted : d.amount), { size: 36, weight: 700, mono: true, anchor: 'end' }));
  y += boxH + 22;

  const para = (label: string, body: string) => {
    y += 22; els.push(text(M, y, label.toUpperCase(), { size: 11.5, weight: 700, fill: C.muted, spacing: 1.8 }));
    for (const l of wrapText(body, 17, inner)) { y += 26; els.push(text(M, y, l, { size: 17 })); }
    y += 10;
  };
  if (!decision && d.justification) para('Justification', d.justification);
  if (decision && d.comment) para('Observations', d.comment);

  y += 26; els.push(rule(M, y, W - M, 2));
  const foot = decision
    ? (granted > 0 ? `Les crédits sont imputés sur l’${budget.replace(' · ', ' de ').replace(/^E/, 'e')} et mis à disposition du service par la Préfecture de police, Direction des impôts et cotisations.${d.decidedBy ? ` Décision : ${d.decidedBy}.` : ''}`
      : `Aucun crédit n’est imputé. Décision de la Préfecture de police, Direction des impôts et cotisations.${d.decidedBy ? ` ${d.decidedBy}.` : ''}`)
    : 'Demande enregistrée par la Préfecture de police, Direction des impôts et cotisations. La décision, article par article, sera communiquée au service.';
  for (const l of wrapText(foot, 13.5, inner)) { y += 22; els.push(text(M, y, l, { size: 13.5, fill: C.muted })); }
  return frame(W, y + 70, els);
}

/** État de paye d'une semaine (tampon « VERSÉE »). */
export function paySvg(d: PayDoc): string {
  const W = 920, M = 58, inner = W - 2 * M;
  const { els, y: y0 } = header(W, 'ÉTAT DE PAYE', d.ref, `Versée le ${longDate(d.paidAt)}`, M);
  let y = y0 + 44;
  const half = inner / 2;
  const f1 = field(M, y, 'Service', d.service, half - 20), f2 = field(M + half, y, 'Semaine', weekLabel(d.period), half - 20);
  els.push(...f1.els, ...f2.els); y += Math.max(f1.h, f2.h) + 14;
  const f3 = field(M, y, 'Budget', 'Enveloppe Salaires · Préfecture', half - 20), f4 = field(M + half, y, 'Agents', String(d.agentsCount), half - 20);
  els.push(...f3.els, ...f4.els); y += Math.max(f3.h, f4.h) + 24;
  els.push(text(M, y, 'AGENTS', { size: 11, weight: 700, fill: C.muted, spacing: 1.8 })); y += 30;
  const cx = [M + inner * 0.56, M + inner * 0.69, M + inner * 0.83, W - M];
  els.push(text(M, y, 'Agent', { size: 13, weight: 600, fill: C.muted }));
  ['Heures', 'Taux', 'Prime', 'Versé'].forEach((h, i) => els.push(text(cx[i]!, y, h, { size: 13, weight: 600, fill: C.muted, anchor: 'end' })));
  y += 12; els.push(rule(M, y, W - M));
  for (const l of d.lines) {
    y += 26;
    els.push(text(M, y, l.nom, { size: 14.5, weight: 600 }));
    els.push(text(cx[0]!, y, hours(l.heures), { size: 13.5, mono: true, anchor: 'end' }), text(cx[1]!, y, l.taux != null ? euro(l.taux) : '—', { size: 13.5, mono: true, anchor: 'end' }),
      text(cx[2]!, y, l.prime ? euro(l.prime) : '—', { size: 13.5, mono: true, anchor: 'end' }), text(cx[3]!, y, euro(l.verse), { size: 13.5, mono: true, anchor: 'end' }));
    for (const dl of l.detail ? wrapText(l.detail, 11.5, inner * 0.48) : []) { y += 17; els.push(text(M, y, dl, { size: 11.5, fill: C.muted })); }
    y += 14; els.push(rule(M, y, W - M));
  }
  y += 12;
  const kv = (k: string, v: string) => { y += 32; els.push(text(M, y, k, { size: 15, fill: C.muted }), text(W - M, y, v, { size: 15, mono: true, anchor: 'end' })); y += 12; els.push(rule(M, y, W - M)); };
  kv('Payes dues', euro(d.total));
  kv('dont primes de présence', euro(d.primes));
  kv('Enveloppe Salaires avant versement', euro(d.envelopeBefore));
  kv('Enveloppe Salaires après versement', euro(d.envelopeAfter));
  y += 26;
  const boxH = 80;
  els.push(`<rect x="${M}" y="${y}" width="${inner}" height="${boxH}" fill="none" stroke="${C.ink}" stroke-width="2.5"/>`);
  els.push(text(M + 22, y + boxH / 2 + 6, 'Total versé', { size: 17, weight: 700 }));
  els.push(stamp(M + inner * 0.45, y + boxH / 2, 'VERSÉE', C.green, 30));
  els.push(text(W - M - 22, y + boxH / 2 + 12, euro(d.total), { size: 30, weight: 700, mono: true, anchor: 'end' }));
  y += boxH + 26;
  if (d.envelopeAfter < 0) {
    els.push(text(M, y, 'ENVELOPPE', { size: 11, weight: 700, fill: C.muted, spacing: 1.8 }));
    y += 26; els.push(text(M, y, `Enveloppe Salaires insuffisante : ${euro(-d.envelopeAfter)} à couvrir.`, { size: 16, fill: C.red }));
    y += 16;
  }
  y += 22; els.push(rule(M, y, W - M, 2));
  const foot = `Paye à l’heure de service, au taux horaire du grade, plus la prime de présence du palier atteint. Versée par ${d.paidBy ?? 'la Préfecture de police'} · Préfecture de police · Direction des impôts et cotisations.`;
  for (const l of wrapText(foot, 12.5, inner)) { y += 20; els.push(text(M, y, l, { size: 12.5, fill: C.muted })); }
  return frame(W, y + 60, els);
}

export function docSvg(kind: BudgetDocKind, data: unknown): string {
  return kind === 'etat_paye' ? paySvg(data as PayDoc) : requestSvg(data as RequestDoc, kind);
}

export const FONT_FILES = ['Inter-Regular.otf', 'Inter-SemiBold.otf', 'Inter-Bold.otf', 'Inter-ExtraBold.otf', 'JetBrainsMono-Regular.ttf', 'JetBrainsMono-Bold.ttf'];
export const docPath = (accountId: string, ref: string, id: string) => `${accountId}/${ref}-${id.slice(0, 8)}.png`;
