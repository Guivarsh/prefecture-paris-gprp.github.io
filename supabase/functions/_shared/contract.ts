// Rendu d'un contrat à partir de sa version figée (modèle instantané + données).
// Partagé par le site (lecteur, téléchargement) et l'Edge Function (archivage) :
// le même document est produit des deux côtés.
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from 'pdf-lib';
import { pdfSafe } from './assessmentPdf.ts';

export interface ContractTemplate { fields: Record<string, string>; articles: { titre: string; texte: string }[]; file?: FileTemplateRef | null }
/** Instantané d'un modèle fichier (Word, odt, PDF) figé dans la version du contrat. */
export interface FileTemplateRef {
  version_id: string; name: string; format: 'docx' | 'odt' | 'pdf'; path: string; sha256: string;
  mapping: Record<string, MappingEntry>;
}
export type MappingEntry =
  | { source: 'champ'; key: string }
  | { source: 'saisie'; key: string; label: string }
  | { source: 'fixe'; value: string }
  | { source: 'ignorer' };
export type ContractData = Record<string, string | number | null | undefined>;
export interface ContractSignature { role: 'agent' | 'prefecture'; rp_name: string; discord_id: string; signer_quality: string | null; signed_at: string; content_hash: string }
export interface ContractDoc {
  ref: string; kind: 'contrat' | 'avenant' | 'renouvellement'; version: number; status: string;
  data: ContractData; template: ContractTemplate; content_hash: string; signatures: ContractSignature[];
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
export function fmt(v: unknown): string {
  if (v == null || v === '') return '…';
  if (typeof v === 'number') return new Intl.NumberFormat('fr-FR').format(v);
  const s = String(v);
  if (ISO_DATE.test(s)) {
    const d = new Date(`${s}T12:00:00Z`);
    if (!Number.isNaN(d.getTime())) return new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeZone: 'UTC' }).format(d);
  }
  return s;
}

/** Remplace les variables {{champ}} par les données du contrat, puis du modèle. */
export function fillTemplate(text: string, data: ContractData, fields: Record<string, string>): string {
  const ctx: Record<string, unknown> = { ...fields, ...data };
  ctx.finTexte = data.fin ? ` jusqu’au ${fmt(data.fin)}` : '';
  ctx.equipements = String(fields.equipements ?? '').split('\n').filter(Boolean).join(', ');
  return text.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (_, k: string) => (k === 'finTexte' ? String(ctx.finTexte) : fmt(ctx[k])));
}

export const KIND_TITLE: Record<ContractDoc['kind'], string> = {
  contrat: 'Contrat de travail', avenant: 'Avenant au contrat de travail', renouvellement: 'Renouvellement du contrat de travail',
};

export function renderContract(doc: Pick<ContractDoc, 'kind' | 'data' | 'template'>) {
  const articles = doc.template.articles.map((a) => ({ titre: fillTemplate(a.titre, doc.data, doc.template.fields), texte: fillTemplate(a.texte, doc.data, doc.template.fields) }));
  if (doc.kind !== 'contrat' && doc.data.objet) articles.splice(1, 0, { titre: 'Objet', texte: String(doc.data.objet) });
  return { title: KIND_TITLE[doc.kind], articles };
}

const fmtDateTime = (s: string) => new Intl.DateTimeFormat('fr-FR', { dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Paris' }).format(new Date(s));

/** Coupe un texte en lignes tenant dans la largeur donnée. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(text.replace(/\n/g, '\u0001')).split('\u0001')) {
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      const tryLine = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(tryLine, size) <= width) line = tryLine;
      else { if (line) out.push(line); line = word; }
    }
    out.push(line);
  }
  return out;
}

export async function buildContractPdf(doc: ContractDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  const { title, articles } = renderContract(doc);
  pdf.setTitle(`${title} ${doc.ref}`);
  pdf.setCreator('Préfecture de Police - Espace RP');
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const W = 595.28, H = 841.89, M = 56, TW = W - 2 * M;
  const pages: PDFPage[] = [];
  let page!: PDFPage; let y = 0;
  const newPage = () => { page = pdf.addPage([W, H]); pages.push(page); y = H - M; };
  const ensure = (h: number) => { if (y - h < M + 30) newPage(); };
  newPage();
  const text = (t: string, x: number, size: number, f: PDFFont = font, color = rgb(0.1, 0.1, 0.15)) => page.drawText(t, { x, y, size, font: f, color });

  page.drawRectangle({ x: M, y: y - 4, width: 6, height: 24, color: rgb(0.12, 0.23, 0.54) });
  text('PRÉFECTURE DE POLICE DE PARIS', M + 14, 9, bold); y -= 12;
  text(pdfSafe('Document interne au jeu de rôle - sans valeur juridique réelle'), M + 14, 7); y -= 34;
  text(pdfSafe(title.toUpperCase()), M, 17, bold); y -= 18;
  text(pdfSafe(`Référence ${doc.ref} - version ${doc.version}`), M, 9, font, rgb(0.4, 0.4, 0.45)); y -= 28;

  for (const a of articles) {
    const lines = wrap(a.texte, font, 10, TW);
    ensure(18 + Math.min(lines.length, 3) * 14);
    text(pdfSafe(a.titre), M, 11, bold); y -= 16;
    for (const l of lines) { ensure(14); text(l, M, 10); y -= 14; }
    y -= 10;
  }

  ensure(120);
  y -= 6;
  text('Signatures', M, 11, bold); y -= 18;
  const colW = TW / 2 - 10;
  const top = y;
  const block = (x: number, label: string, s: ContractSignature | undefined) => {
    y = top;
    page.drawRectangle({ x, y: y - 78, width: colW, height: 86, borderColor: rgb(0.8, 0.82, 0.88), borderWidth: 0.8 });
    y -= 6; text(pdfSafe(label), x + 10, 9, bold); y -= 16;
    if (!s) { text(pdfSafe('En attente de signature'), x + 10, 9, font, rgb(0.5, 0.5, 0.55)); return; }
    text(pdfSafe(s.rp_name), x + 10, 10, bold); y -= 13;
    if (s.signer_quality) { text(pdfSafe(s.signer_quality), x + 10, 8); y -= 12; }
    text(pdfSafe(`Signé le ${fmtDateTime(s.signed_at)}`), x + 10, 8); y -= 12;
    text(pdfSafe(`Discord ${s.discord_id}`), x + 10, 7, font, rgb(0.4, 0.4, 0.45));
  };
  block(M, "L'agent", doc.signatures.find((s) => s.role === 'agent'));
  block(M + colW + 20, 'Pour la Préfecture', doc.signatures.find((s) => s.role === 'prefecture'));
  y = top - 96;
  text(pdfSafe(`Empreinte du document (SHA-256) : ${doc.content_hash}`), M, 6.5, font, rgb(0.45, 0.45, 0.5));

  pages.forEach((p, i) => p.drawText(pdfSafe(`${doc.ref} v${doc.version} - page ${i + 1}/${pages.length}`), { x: M, y: 30, size: 8, font, color: rgb(0.5, 0.5, 0.55) }));
  return pdf.save();
}

export const contractPath = (agentId: string, ref: string, version: number, final: boolean, ext: 'pdf' | 'docx' | 'odt' = 'pdf') =>
  `${agentId}/contrats/${ref}-v${version}${final ? '-signe' : ''}.${ext}`;
