// Contrôle fiscal en image (même présentation que l'avis d'imposition) : avis de contrôle à
// l'ouverture, convocation, puis conclusion à la clôture. Joint au message Discord de
// l'entreprise et produit par l'Edge Function budget-docs à partir d'un instantané.
import { frDateTime } from './dates.ts';
import { C, emblem, euro, field, frame, header, longDate, rule, stamp, text, wrapText } from './budgetDocs.ts';

export type ControleStage = 'ouverture' | 'convocation' | 'cloture';
export interface ControleDoc {
  kind: 'controle'; stage: ControleStage; ref: string; controlRef: string; company: string; issuedAt: string; openedAt: string;
  origin: string; reason: string | null; periods: string | null; controller: string | null;
  convocationAt: string | null; convocationPlace: string | null;
  conclusion: 'conforme' | 'redressement' | 'sanction' | null; adjustment: number | null; findings: string | null;
  sanctions?: ControleSanction[];
}
export interface ControleSanction { kind: 'amende' | 'avertissement' | 'fermeture' | 'autre'; amount?: number | null; ends_at?: string | null; label?: string | null }

/** « Amende de 5 000 € », « Fermeture administrative jusqu’au 12/12/2026 »… */
export function sanctionLabel(s: ControleSanction): string {
  if (s.kind === 'amende') return `Amende de ${euro(s.amount ?? 0)}`;
  if (s.kind === 'avertissement') return 'Avertissement';
  if (s.kind === 'fermeture') return `Fermeture administrative${s.ends_at ? ` jusqu’au ${longDate(s.ends_at)}` : ''}`;
  return s.label || 'Autre sanction';
}

const TITLES: Record<ControleStage, string> = { ouverture: 'AVIS DE CONTRÔLE FISCAL', convocation: 'CONVOCATION', cloture: 'CONCLUSION DU CONTRÔLE' };
const CONCLUSIONS = {
  conforme: { label: 'Situation conforme', stamp: 'CONFORME', color: C.green },
  redressement: { label: 'Redressement', stamp: 'REDRESSEMENT', color: C.red },
  sanction: { label: 'Sanction', stamp: 'SANCTION', color: C.red },
} as const;

const WEEKDAY = new Intl.DateTimeFormat('fr-FR', { weekday: 'long', timeZone: 'Europe/Paris' });
const when = (iso: string) => `${WEEKDAY.format(new Date(iso))} ${frDateTime(iso)}`;

export function controleSvg(d: ControleDoc): string {
  const W = 1000, M = 64, inner = W - 2 * M, half = inner / 2;
  const { els, y: y0 } = header(W, { embleme: 'GRAND PARIS', entete: 'PRÉFECTURE DE POLICE · IMPÔTS ET COTISATIONS' }, TITLES[d.stage], d.controlRef,
    `Émis le ${longDate(d.issuedAt)}`, M);
  let y = y0 + 44;
  const pair = (a: [string, string], b: [string, string]) => {
    const f1 = field(M, y, a[0], a[1], half - 20), f2 = field(M + half, y, b[0], b[1], half - 20);
    els.push(...f1.els, ...f2.els); y += Math.max(f1.h, f2.h) + 14;
  };
  pair(['Entreprise', d.company], ['Contrôleur', d.controller ?? 'Finances publiques']);
  pair(['Ouvert le', longDate(d.openedAt)], ['Origine', d.origin === 'tirage' ? 'Tirage au sort' : 'Ciblage des Finances publiques']);
  y -= 4;
  els.push(rule(M, y, W - M));
  const row = (label: string, value: string, color: string = C.ink, bold = false) => {
    const lines = wrapText(value || '—', 17, half + 60);
    y += 36;
    els.push(text(M, y, label, { size: 17, weight: bold ? 700 : 400, fill: bold ? C.ink : C.muted }));
    lines.forEach((l, i) => els.push(text(W - M, y + i * 24, l, { size: 17, weight: bold ? 700 : 400, anchor: 'end', fill: color })));
    y += 16 + (lines.length - 1) * 24; els.push(rule(M, y, W - M));
  };
  row('Périodes contrôlées', d.periods ?? 'Ensemble des déclarations');
  if (d.stage !== 'cloture' && d.reason) row('Motif', d.reason);
  if (d.stage === 'convocation' && d.convocationPlace) row('Lieu', d.convocationPlace, C.ink, true);
  if (d.stage === 'cloture' && d.conclusion) row('Conclusion', CONCLUSIONS[d.conclusion].label, CONCLUSIONS[d.conclusion].color, true);
  if (d.stage === 'cloture' && d.conclusion === 'sanction') {
    for (const s of d.sanctions ?? []) row('Sanction', sanctionLabel(s), C.red, true);
    if ((d.adjustment ?? 0) > 0) row('Redressement', euro(d.adjustment!), C.red, true);
  }

  y += 34;
  const boxH = 100;
  const box = (label: string, sub: string, st: { label: string; color: string }, value: string, valueSize = 26, valueColor: string = C.ink, stampAt = 0.47) => {
    els.push(`<rect x="${M}" y="${y}" width="${inner}" height="${boxH}" fill="none" stroke="${st.color === C.green ? C.ink : st.color}" stroke-width="2.5"/>`);
    els.push(text(M + 26, y + boxH / 2 - 6, label, { size: 20, weight: 700 }));
    els.push(text(M + 26, y + boxH / 2 + 22, sub, { size: 14, fill: C.muted }));
    els.push(stamp(M + inner * stampAt, y + boxH / 2, st.label, st.color, 24));
    els.push(text(W - M - 26, y + boxH / 2 + 10, value, { size: valueSize, weight: 700, mono: true, anchor: 'end', fill: valueColor }));
    y += boxH + 34;
  };
  let foot: string;
  if (d.stage === 'ouverture') {
    box('Contrôle ouvert', 'Finances publiques', { label: 'CONTRÔLE', color: C.orange }, 'EN COURS', 26);
    foot = 'Les Finances publiques ouvrent un contrôle fiscal de votre entreprise. Vous recevrez une convocation précisant la date et le lieu de l’entretien. '
      + 'Conservez dès maintenant vos justificatifs (factures, salaires, mouvements de fonds) pour les périodes contrôlées. '
      + 'Le suivi du contrôle est disponible dans votre espace entreprise, onglet « Contrôles ».';
  } else if (d.stage === 'convocation') {
    box('Rendez-vous', 'heure de Paris', { label: 'CONVOCATION', color: C.orange }, d.convocationAt ? frDateTime(d.convocationAt).replace(' à ', ' · ') : '—', 26, C.ink, 0.4);
    foot = `Le dirigeant de l’entreprise est convoqué ${d.convocationAt ? `le ${when(d.convocationAt)} (heure de Paris)` : 'à la date indiquée'}`
      + `${d.convocationPlace ? `, ${d.convocationPlace}` : ''}. Munissez-vous de vos justificatifs pour les périodes contrôlées. `
      + 'En cas d’empêchement, prévenez les Finances publiques avant le rendez-vous : une absence non justifiée peut entraîner une sanction.';
  } else {
    const c = CONCLUSIONS[d.conclusion ?? 'conforme'];
    const red = (d.adjustment ?? 0) > 0;
    const fines = d.conclusion === 'sanction' ? (d.sanctions ?? []).reduce((t, s) => t + (s.kind === 'amende' ? s.amount ?? 0 : 0), 0) : 0;
    const due = (d.adjustment ?? 0) + fines;
    const closing = (d.sanctions ?? []).find((s) => s.kind === 'fermeture');
    if (due > 0) box('Montant à régler', [red && 'redressement', fines && 'amende'].filter(Boolean).join(' et ') || 'contrôle clos', { label: c.stamp, color: c.color }, euro(due), 34, C.red);
    else box('Résultat du contrôle', 'contrôle clos', { label: c.stamp, color: c.color },
      d.conclusion === 'sanction' ? (closing ? 'FERMETURE' : sanctionLabel((d.sanctions ?? [])[0] ?? { kind: 'autre' }).toUpperCase().slice(0, 22)) : c.label.toUpperCase(), 22, c.color);
    if (d.findings) {
      els.push(text(M, y, 'Rapport de contrôle', { size: 14.5, weight: 700 }));
      for (const l of wrapText(d.findings, 15.5, inner).slice(0, 18)) { y += 24; els.push(text(M, y, l, { size: 15.5 })); }
      y += 30;
    }
    foot = d.conclusion === 'conforme'
      ? 'Le contrôle n’a relevé aucune anomalie : votre situation fiscale est conforme. Aucune somme n’est due au titre de ce contrôle.'
      : `Le contrôle a relevé des anomalies.${due > 0 ? ` La somme de ${euro(due)} est enregistrée dans votre espace entreprise, onglet « Sanctions », et doit être réglée auprès de la Préfecture de police, Direction des impôts et cotisations.` : ''}`
        + `${closing ? ` Votre établissement fait l’objet d’une fermeture administrative${closing.ends_at ? ` jusqu’au ${longDate(closing.ends_at)}` : ''}.` : ''} `
        + 'Vous pouvez contester cette décision auprès des Finances publiques.';
  }
  els.push(rule(M, y, W - M, 2));
  for (const l of wrapText(foot, 14.5, inner)) { y += 24; els.push(text(M, y, l, { size: 14.5, fill: C.muted })); }
  y += 34;
  els.push(text(M, y, 'Référence à rappeler', { size: 14.5, weight: 700 }));
  y += 26; els.push(text(M, y, d.controlRef, { size: 18, weight: 700, mono: true }));
  els.push(emblem(W - M - 34, y - 18, 30));
  return frame(W, y + 66, els);
}

export const controlePath = (companyId: string, d: Pick<ControleDoc, 'controlRef' | 'stage'>, id: string) => `${companyId}/controles/${d.controlRef}-${d.stage}-${id.slice(0, 8)}.png`;

const BASE: ControleDoc = {
  kind: 'controle', stage: 'ouverture', ref: 'CTRL-EXEMPLE', controlRef: 'CTRL-EXEMPLE', company: 'Taxi G7', issuedAt: '2026-12-05T14:00:00Z', openedAt: '2026-12-05T14:00:00Z',
  origin: 'ciblage', reason: 'Écart entre le chiffre d’affaires déclaré et l’activité constatée.', periods: '2026-S46 à 2026-S48', controller: 'Jean DUPONT',
  convocationAt: null, convocationPlace: null, conclusion: null, adjustment: null, findings: null,
};
export const SAMPLE_CONTROLES: Record<ControleStage | 'sanction', ControleDoc> = {
  ouverture: BASE,
  convocation: { ...BASE, stage: 'convocation', issuedAt: '2026-12-06T10:00:00Z', convocationAt: '2026-12-08T19:00:00Z', convocationPlace: 'Préfecture de police, bureau des Finances publiques' },
  cloture: { ...BASE, stage: 'cloture', issuedAt: '2026-12-09T20:00:00Z', convocationAt: '2026-12-08T19:00:00Z', conclusion: 'redressement', adjustment: 25000,
    findings: 'Chiffre d’affaires minoré de 120 000 € sur la semaine 47. Justificatifs de charges incomplets.' },
  sanction: { ...BASE, stage: 'cloture', issuedAt: '2026-12-09T20:00:00Z', convocationAt: '2026-12-08T19:00:00Z', conclusion: 'sanction', adjustment: 10000,
    sanctions: [{ kind: 'amende', amount: 15000 }, { kind: 'fermeture', ends_at: '2026-12-12T22:59:00Z' }],
    findings: 'Absence de déclaration sur trois semaines et dissimulation de recettes.' },
};
