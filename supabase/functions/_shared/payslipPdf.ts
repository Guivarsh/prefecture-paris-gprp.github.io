// Bulletin de paie PDF à partir de l'INSTANTANÉ figé (jamais recalculé).
import { PDFDocument, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import { euro, pdfSafe } from './assessmentPdf.ts';

export interface PayslipForPdf {
  ref: string; version: number; period: string; status: string; amount: number; validated_at: string; validated_by_name: string | null;
  paid_at: string | null; correction_reason: string | null; agent_id: string;
  snapshot: {
    agent: { nom: string; matricule: string; discordId: string; grade: string | null; service: string | null };
    debut: string; fin: string; heures: number; heuresPayees: number; plafondHeures: number | null; taux: number; tauxSource: string;
    salaire: number; prime: number; primeNom: string; bonus: number; bonusMotif: string | null; retenues: { nom: string; montant: number }[];
    totalRetenues: number; brut: number; plafonne: boolean; payeMax: number | null; regles: number;
  };
}

const d = (s: string) => pdfSafe(new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${s.slice(0, 10)}T12:00:00Z`)));
const n = (x: number) => pdfSafe(new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(x));

export async function buildPayslipPdf(p: PayslipForPdf): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Bulletin de paie ${p.ref} ${p.period}`);
  doc.setCreator('Préfecture de Police - Espace RP');
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 56;
  const page = doc.addPage([W, H]);
  let y = H - M;
  const t = (s: string, x: number, size = 10, f: PDFFont = font, color = rgb(0.1, 0.1, 0.15)) => page.drawText(pdfSafe(s), { x, y, size, font: f, color });
  const r = (s: string, xr: number, size = 10, f: PDFFont = font) => { const v = pdfSafe(s); page.drawText(v, { x: xr - f.widthOfTextAtSize(v, size), y, size, font: f }); };
  const line = () => page.drawLine({ start: { x: M, y: y + 4 }, end: { x: W - M, y: y + 4 }, thickness: 0.5, color: rgb(0.8, 0.82, 0.88) });
  const s = p.snapshot;

  page.drawRectangle({ x: M, y: y - 4, width: 6, height: 24, color: rgb(0.12, 0.23, 0.54) });
  t('PRÉFECTURE DE POLICE DE PARIS', M + 14, 9, bold); y -= 12;
  t('Document interne au jeu de rôle - sans valeur juridique réelle', M + 14, 7); y -= 34;
  t('BULLETIN DE PAIE', M, 17, bold); y -= 18;
  t(`Référence ${p.ref}${p.version > 1 ? ` - version ${p.version} (correction)` : ''}`, M, 9, font, rgb(0.4, 0.4, 0.45)); y -= 28;
  const kv = (k: string, v: string) => { t(k, M, 10, font, rgb(0.4, 0.4, 0.45)); t(v, M + 150, 10); y -= 15; };
  kv('Agent', `${s.agent.nom} (${s.agent.matricule})`);
  kv('Grade', s.agent.grade ?? '-'); kv('Service', s.agent.service ?? '-');
  kv('Période', `${p.period} - du ${d(s.debut)} au ${d(s.fin)}`);
  kv('Validé le', `${d(p.validated_at)}${p.validated_by_name ? ` par ${p.validated_by_name}` : ''}`);
  kv('Paiement', p.paid_at ? `versé le ${d(p.paid_at)}` : 'à verser');
  if (p.correction_reason) kv('Motif de correction', p.correction_reason);
  y -= 12;

  t('Élément', M, 9, bold); r('Base', 330, 9, bold); r('Taux', 420, 9, bold); r('Montant', W - M, 9, bold); y -= 8; line(); y -= 10;
  const row = (label: string, base: string, rate: string, amount: number) => { t(label, M, 10); r(base, 330); r(rate, 420); r(euro(amount), W - M); y -= 16; };
  row(`Heures de service${s.plafondHeures != null && s.heures > s.heuresPayees ? ` (${n(s.heures)} h, plafond ${n(s.plafondHeures)} h)` : ''}`,
    `${n(s.heuresPayees)} h`, `${euro(s.taux)}/h`, s.salaire);
  if (s.prime > 0) row(`Prime : ${s.primeNom}`, `${n(s.heures)} h`, '', s.prime);
  if (s.bonus > 0) row(`Bonus${s.bonusMotif ? ` : ${s.bonusMotif}` : ''}`, '', '', s.bonus);
  for (const x of s.retenues) row(`Retenue : ${x.nom}`, '', '', -x.montant);
  y -= 2; line(); y -= 12;
  t('NET À PAYER', M, 12, bold); r(euro(p.amount), W - M, 12, bold); y -= 18;
  if (s.plafonne && s.payeMax != null) { t(`Montant plafonné à ${euro(s.payeMax)} (règles de paie v${s.regles}).`, M, 8, font, rgb(0.4, 0.4, 0.45)); y -= 12; }
  t(`Taux appliqué : ${s.tauxSource} - règles de paie version ${s.regles}.`, M, 8, font, rgb(0.4, 0.4, 0.45));
  page.drawText(pdfSafe(`${p.ref} v${p.version} - page 1/1`), { x: M, y: 30, size: 8, font, color: rgb(0.5, 0.5, 0.55) });
  return doc.save();
}

export const payslipPath = (p: Pick<PayslipForPdf, 'agent_id' | 'ref' | 'version'>) => `${p.agent_id}/bulletins/${p.ref}-v${p.version}.pdf`;
