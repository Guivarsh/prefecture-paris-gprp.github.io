// Modèles de contrat fournis en fichier (Word .docx, OpenDocument .odt, PDF à
// champs de formulaire ou à balises écrites dans le texte). Détection des balises, remplissage, attestation de
// signature. Partagé par le site (aperçu, lecture, téléchargement) et l'Edge
// Function (archivage) : le même fichier est produit des deux côtés.
import { frDateTime } from './dates.ts';
import { unzipSync, zipSync, strFromU8, strToU8, type Zippable } from 'fflate';
import { PDFCheckBox, PDFDocument, PDFTextField, StandardFonts, rgb, type PDFFont } from 'pdf-lib';
import fontkit from '@pdf-lib/fontkit';
import { pdfSafe } from './assessmentPdf.ts';
import { fmt, KIND_TITLE, wrap, type ContractDoc, type ContractSignature, type FileTemplateRef, type MappingEntry } from './contract.ts';

export type FileFormat = FileTemplateRef['format'];
export const FILE_MIME: Record<FileFormat, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  odt: 'application/vnd.oasis.opendocument.text',
  pdf: 'application/pdf',
};

export function formatOf(fileName: string): FileFormat | null {
  const ext = fileName.toLowerCase().split('.').pop();
  return ext === 'docx' || ext === 'odt' || ext === 'pdf' ? ext : null;
}

/** Balises reconnues dans un document Word / odt : {{x}}, {x}, «x», <<x>>, [[x]], [X], [insérer …]. */
const TAG_RE = /\{\{\s*([^{}\0]{1,60}?)\s*\}\}|«\s*([^«»\0]{1,60}?)\s*»|<<\s*([^<>\0]{1,60}?)\s*>>|\[\[\s*([^[\]\0]{1,60}?)\s*\]\]|\{([A-Za-zÀ-ÿ_][\wÀ-ÿ .-]{0,40})\}|\[([A-ZÀ-Ý_][A-Z0-9À-Ý_ .-]{0,40})\]|\[([Ii]ns[ée]rer[^[\]\0]{0,40}?)\]/g;
const normTag = (t: string) => t.replace(/\s+/g, ' ').trim();

// -----------------------------------------------------------------------------
// Vue « texte » d'un XML : chaque caractère visible (entité = 1 caractère) garde
// sa position dans le XML, pour trouver une balise coupée en plusieurs « runs »
// Word (mise en forme) et la remplacer en conservant la mise en forme du début.
// -----------------------------------------------------------------------------
interface Unit { start: number; end: number; ch: string }
const ENT: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

function textView(xml: string, format: 'docx' | 'odt'): { text: string; units: (Unit | null)[] } {
  const units: (Unit | null)[] = [];
  let text = '';
  let inText = format === 'odt';
  let i = 0;
  while (i < xml.length) {
    const c = xml[i]!;
    if (c === '<') {
      const close = xml.indexOf('>', i);
      const tag = xml.slice(i, close + 1);
      if (format === 'docx') {
        if (/^<w:t[\s>]/.test(tag) && !tag.endsWith('/>')) inText = true;
        else if (tag === '</w:t>') inText = false;
        if (tag === '</w:p>') { text += '\0'; units.push(null); }
      } else if (/^<\/text:(p|h)>/.test(tag) || /^<text:(tab|line-break)\b/.test(tag)) { text += '\0'; units.push(null); }
      i = close + 1;
      continue;
    }
    let end = i + 1; let ch = c;
    if (c === '&') {
      const semi = xml.indexOf(';', i);
      const name = xml.slice(i + 1, semi);
      ch = name[0] === '#' ? String.fromCodePoint(name[1] === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10)) : ENT[name] ?? '?';
      end = semi + 1;
    }
    if (inText) { text += ch; units.push({ start: i, end, ch }); }
    i = end;
  }
  return { text, units };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Police « manuscrite » des signatures (fichier servi par le site : /fonts). */
export const HAND_FONT = { name: 'Dancing Script', file: 'DancingScript-Regular.ttf' };
const HAND_RPR = `<w:rPr><w:rFonts w:ascii="${HAND_FONT.name}" w:hAnsi="${HAND_FONT.name}" w:cs="${HAND_FONT.name}"/><w:color w:val="1F3A8A"/><w:sz w:val="40"/><w:szCs w:val="40"/></w:rPr>`;
export type Resolved = string | { hand: string } | null;

/** Propriétés du « run » Word qui contient la position (pour reprendre la mise en forme après une signature). */
function runProps(xml: string, at: number): string {
  const start = Math.max(xml.lastIndexOf('<w:r>', at), xml.lastIndexOf('<w:r ', at));
  if (start < 0) return '';
  const m = /^<w:r(?:\s[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)?/.exec(xml.slice(start, at));
  return m?.[1] ?? '';
}

function replaceInXml(xml: string, format: 'docx' | 'odt', resolve: (tag: string) => Resolved): string {
  const { text, units } = textView(xml, format);
  const edits: { start: number; end: number; insert: string }[] = [];
  for (const m of text.matchAll(TAG_RE)) {
    const raw = resolve(normTag(m[0]));
    if (raw == null) continue;
    const span = units.slice(m.index!, m.index! + m[0].length) as Unit[];
    if (typeof raw !== 'string' && format === 'docx') {
      // Signature : nom écrit dans la police manuscrite, dans un run à part.
      const insert = `</w:t></w:r><w:r>${HAND_RPR}<w:t xml:space="preserve">${esc(raw.hand)}</w:t></w:r><w:r>${runProps(xml, span[0]!.start)}<w:t xml:space="preserve">`;
      edits.push({ start: span[0]!.start, end: span[0]!.end, insert });
      for (const u of span.slice(1)) edits.push({ start: u.start, end: u.end, insert: '' });
      continue;
    }
    const value = typeof raw === 'string' ? raw : raw.hand;
    const lines = value.split('\n').map(esc);
    const insert = format === 'docx' ? lines.join('</w:t><w:br/><w:t xml:space="preserve">') : lines.join('<text:line-break/>');
    edits.push({ start: span[0]!.start, end: span[0]!.end, insert });
    for (const u of span.slice(1)) edits.push({ start: u.start, end: u.end, insert: '' });
  }
  edits.sort((a, b) => b.start - a.start);
  let out = xml;
  for (const e of edits) out = out.slice(0, e.start) + e.insert + out.slice(e.end);
  // Les espaces autour d'une valeur doivent être conservés par Word.
  if (format === 'docx') out = out.replace(/<w:t>/g, '<w:t xml:space="preserve">');
  return out;
}

const PARTS = { docx: /^word\/(document|header\d*|footer\d*|footnotes|endnotes)\.xml$/, odt: /^(content|styles)\.xml$/ };

function openZip(bytes: Uint8Array, format: 'docx' | 'odt') {
  let files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes); } catch { throw new Error(`Fichier ${format} illisible (archive invalide)`); }
  const main = format === 'docx' ? 'word/document.xml' : 'content.xml';
  if (!files[main]) throw new Error(`Ce fichier n'est pas un document ${format === 'docx' ? 'Word (.docx)' : 'OpenDocument (.odt)'} valide`);
  return files;
}

/** Balises présentes dans le modèle (ou noms des champs de formulaire du PDF). */
// -----------------------------------------------------------------------------
// PDF à balises écrites dans le texte ({{nom}}…) : le texte et sa position sont
// lus avec pdf.js (fourni par l'appelant : navigateur ou Edge Function), puis la
// valeur est écrite à la place de la balise.
// -----------------------------------------------------------------------------
interface PdfTextItem { str: string; transform: number[]; width: number }
export interface PdfTextReader {
  getDocument(src: { data: Uint8Array; isEvalSupported?: boolean; useSystemFonts?: boolean; verbosity?: number }): {
    promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: unknown[] }> }>; destroy(): Promise<void> }>;
  };
}
export interface PdfTagHit { tag: string; page: number; x: number; y: number; width: number; size: number }

export async function findPdfTextTags(bytes: Uint8Array, reader: PdfTextReader): Promise<PdfTagHit[]> {
  const doc = await reader.getDocument({ data: bytes.slice(), isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  const hits: PdfTagHit[] = [];
  try {
    for (let p = 1; p <= doc.numPages; p++) {
      const items = (await (await doc.getPage(p)).getTextContent()).items
        .filter((i): i is PdfTextItem => typeof (i as PdfTextItem).str === 'string' && Array.isArray((i as PdfTextItem).transform) && (i as PdfTextItem).str.length > 0);
      // Lignes : même hauteur de base ; une balise peut être coupée en plusieurs morceaux.
      const lines = new Map<number, PdfTextItem[]>();
      for (const it of items) { const k = Math.round(it.transform[5]!); (lines.get(k) ?? lines.set(k, []).get(k)!).push(it); }
      for (const [y, row] of lines) {
        row.sort((a, b) => a.transform[4]! - b.transform[4]!);
        let text = ''; const x0: number[] = []; const x1: number[] = []; let prev: number | null = null; let size = 0;
        for (const it of row) {
          const sz = Math.hypot(it.transform[0]!, it.transform[1]!) || 10;
          size = Math.max(size, sz);
          const start = it.transform[4]!;
          if (prev != null && start - prev > sz * 0.2) { text += ' '; x0.push(prev); x1.push(start); }
          const n = it.str.length;
          for (let k = 0; k < n; k++) { text += it.str[k]; x0.push(start + (it.width * k) / n); x1.push(start + (it.width * (k + 1)) / n); }
          prev = start + it.width;
        }
        for (const m of text.matchAll(TAG_RE)) {
          const a = m.index!, b = a + m[0].length - 1;
          hits.push({ tag: normTag(m[0]), page: p - 1, x: x0[a]!, y, width: x1[b]! - x0[a]!, size });
        }
      }
    }
  } finally { await doc.destroy(); }
  return hits;
}

export async function detectTags(bytes: Uint8Array, format: FileFormat, opts: { pdfText?: PdfTextReader | null } = {}): Promise<string[]> {
  const found = new Set<string>();
  if (format === 'pdf') {
    const pdf = await PDFDocument.load(bytes);
    for (const f of pdf.getForm().getFields()) if (f instanceof PDFTextField || f instanceof PDFCheckBox) found.add(f.getName());
    if (opts.pdfText) for (const h of await findPdfTextTags(bytes, opts.pdfText)) found.add(h.tag);
    return [...found];
  }
  const files = openZip(bytes, format);
  for (const [name, data] of Object.entries(files)) {
    if (!PARTS[format].test(name)) continue;
    for (const m of textView(strFromU8(data), format).text.matchAll(TAG_RE)) found.add(normTag(m[0]));
  }
  return [...found];
}

// -----------------------------------------------------------------------------
// Valeurs des balises
// -----------------------------------------------------------------------------
const fmtDateTime = (s: string) => frDateTime(s);

/** Informations du contrat proposées pour les balises (hors saisies libres). */
export const SOURCE_FIELDS: { key: string; label: string; group: string }[] = [
  ...([['nom', 'Nom complet'], ['naissance', 'Date de naissance'], ['adresse', 'Adresse'], ['discordId', 'Identifiant Discord'], ['email', 'Courriel'], ['telephone', 'Téléphone']] as const)
    .map(([key, label]) => ({ key, label, group: 'Agent' })),
  ...([['type', 'Type de contrat'], ['poste', 'Poste'], ['service', 'Service'], ['superieur', 'Supérieur hiérarchique'], ['taux', 'Taux horaire'],
    ['heures', 'Heures hebdomadaires'], ['essai', 'Période d’essai'], ['horaires', 'Horaires'], ['priseFonctions', 'Prise de fonctions'], ['fin', 'Date de fin'], ['dateSignature', 'Date de signature'], ['objet', 'Objet (avenant)']] as const)
    .map(([key, label]) => ({ key, label, group: 'Contrat' })),
  ...([['denomination', 'Dénomination de l’employeur'], ['representant', 'Représentant'], ['qualite', 'Qualité du représentant'], ['fonction', 'Fonction'],
    ['byNom', 'Établi par'], ['lieu', 'Lieu'], ['ville', 'Ville'], ['duree', 'Durée du travail'], ['versement', 'Versement'], ['equipements', 'Équipements'],
    ['exemplaires', 'Exemplaires'], ['renouvellement', 'Condition de renouvellement']] as const).map(([key, label]) => ({ key, label, group: 'Employeur (modèle)' })),
  ...([['ref', 'Référence du contrat'], ['version', 'Numéro de version'], ['titre', 'Type de document'], ['empreinte', 'Empreinte SHA-256'],
    ['signatureAgent', 'Signature de l’agent'], ['dateSignatureAgent', 'Date de signature de l’agent'],
    ['signaturePrefecture', 'Signature de la Préfecture'], ['qualiteSignataire', 'Qualité du signataire Préfecture'], ['dateSignaturePrefecture', 'Date de contre-signature']] as const)
    .map(([key, label]) => ({ key, label, group: 'Document et signatures' })),
];

/** Noms de balise courants rapprochés d'une information (comparaison sans accents ni ponctuation). */
const ALIASES: Record<string, string> = {
  reference: 'ref', referencecontrat: 'ref', numero: 'ref', datefonction: 'priseFonctions', datefonctions: 'priseFonctions', dateprisefonction: 'priseFonctions',
  dateprisefonctions: 'priseFonctions', datedebut: 'priseFonctions', datesignature: 'dateSignature', signature: 'signatureAgent', signaturesalarie: 'signatureAgent',
  signatureagent: 'signatureAgent', signatureemployeur: 'signaturePrefecture', datenaissance: 'naissance', tel: 'telephone', mail: 'email', courriel: 'email',
  nomprenom: 'nom', nometprenom: 'nom', tauxhoraire: 'taux', heureshebdomadaires: 'heures', superieurhierarchique: 'superieur', datefin: 'fin', typecontrat: 'type',
};

/** Suggestion automatique : une balise « {{nom}} », « «Poste» » ou « [TAUX HORAIRE] » est rapprochée d'une information. */
export function suggestMapping(tag: string): MappingEntry {
  const bare = tag.replace(/^[{[«<]+|[}\]»>]+$/g, '').trim();
  const n = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const alias = ALIASES[n(bare)];
  if (alias) return { source: 'champ', key: alias };
  const hit = SOURCE_FIELDS.find((f) => n(f.key) === n(bare) || n(f.label) === n(bare));
  return hit ? { source: 'champ', key: hit.key } : { source: 'ignorer' };
}

export const saisieKey = (label: string) => 'x_' + label.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 40);

export function tagValues(doc: ContractDoc): Record<string, string> {
  const agent = doc.signatures.find((s) => s.role === 'agent');
  const pref = doc.signatures.find((s) => s.role === 'prefecture');
  const sig = (s: ContractSignature | undefined) => (s ? `${s.rp_name} (signature électronique RP)` : 'En attente de signature');
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(doc.template.fields)) if (!k.startsWith('__')) out[k] = fmt(v);
  for (const [k, v] of Object.entries(doc.data)) out[k] = fmt(v);
  out.equipements = String(doc.template.fields.equipements ?? '').split('\n').filter(Boolean).join(', ') || '…';
  Object.assign(out, {
    ref: doc.ref, version: String(doc.version), titre: KIND_TITLE[doc.kind], empreinte: doc.content_hash,
    signatureAgent: sig(agent), dateSignatureAgent: agent ? fmtDateTime(agent.signed_at) : '',
    signaturePrefecture: sig(pref), qualiteSignataire: pref?.signer_quality ?? '', dateSignaturePrefecture: pref ? fmtDateTime(pref.signed_at) : '',
  });
  return out;
}

export function resolveTag(entry: MappingEntry | undefined, values: Record<string, string>): string | null {
  if (!entry || entry.source === 'ignorer') return null;
  if (entry.source === 'fixe') return entry.value;
  return values[entry.key] ?? '…';
}

function attestation(doc: ContractDoc): string[] {
  const a = doc.signatures.find((s) => s.role === 'agent');
  const p = doc.signatures.find((s) => s.role === 'prefecture');
  return [
    `Attestation de signature — ${doc.ref}, version ${doc.version}. Document interne au jeu de rôle, sans valeur juridique réelle.`,
    a ? `Signé par l’agent : ${a.rp_name} (Discord ${a.discord_id}) le ${fmtDateTime(a.signed_at)}.` : 'Signature de l’agent : en attente.',
    p ? `Contre-signé pour la Préfecture : ${p.rp_name}${p.signer_quality ? `, ${p.signer_quality}` : ''} le ${fmtDateTime(p.signed_at)}.` : 'Contre-signature de la Préfecture : en attente.',
    `Empreinte SHA-256 : ${doc.content_hash}`,
  ];
}

// -----------------------------------------------------------------------------
// Police intégrée au document Word (lisible même si elle n'est pas installée).
// Format « odttf » : 32 premiers octets masqués par la clé (GUID) du fontTable.
// -----------------------------------------------------------------------------
export function obfuscateFont(font: Uint8Array, guid: string): Uint8Array {
  const hex = guid.replace(/[{}-]/g, '');
  const key = new Array<number>(16);
  for (let i = 0; i < 16; i++) key[15 - i] = parseInt(hex.substr(i * 2, 2), 16);
  const out = new Uint8Array(font);
  for (let i = 0; i < 32 && i < out.length; i++) out[i] = out[i]! ^ key[i % 16]!;
  return out;
}

function embedFont(files: Record<string, Uint8Array>, name: string, font: Uint8Array) {
  const guid = '{3F2A1C4D-5B6E-4F70-8192-A3B4C5D6E7F8}';
  const rid = 'rIdHandFont1';
  const target = 'fonts/hand-signature.odttf';
  files[`word/${target}`] = obfuscateFont(font, guid);
  const entry = `<w:font w:name="${name}"><w:charset w:val="00"/><w:family w:val="script"/><w:pitch w:val="variable"/><w:embedRegular r:id="${rid}" w:fontKey="${guid}"/></w:font>`;
  const ft = files['word/fontTable.xml'] ? strFromU8(files['word/fontTable.xml']) : null;
  if (ft) {
    let x = ft.replace(new RegExp(`<w:font w:name="${name}"[\\s\\S]*?</w:font>`), '');
    if (!/xmlns:r=/.test(x)) x = x.replace(/<w:fonts\b/, '<w:fonts xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"');
    files['word/fontTable.xml'] = strToU8(x.replace('</w:fonts>', `${entry}</w:fonts>`));
  } else {
    files['word/fontTable.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:fonts xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">${entry}</w:fonts>`);
    const dr = files['word/_rels/document.xml.rels'];
    if (dr && !strFromU8(dr).includes('/fontTable')) {
      files['word/_rels/document.xml.rels'] = strToU8(strFromU8(dr).replace('</Relationships>', '<Relationship Id="rIdFontTableHand" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/fontTable" Target="fontTable.xml"/></Relationships>'));
    }
  }
  const relsName = 'word/_rels/fontTable.xml.rels';
  const rel = `<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/font" Target="${target}"/>`;
  const rels = files[relsName] ? strFromU8(files[relsName]).replace(new RegExp(`<Relationship Id="${rid}"[^>]*/>`), '') : '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  files[relsName] = strToU8(rels.replace('</Relationships>', `${rel}</Relationships>`));
  const ct = strFromU8(files['[Content_Types].xml'] ?? strToU8(''));
  if (ct && !/Extension="odttf"/i.test(ct)) {
    files['[Content_Types].xml'] = strToU8(ct.replace('</Types>', '<Default Extension="odttf" ContentType="application/vnd.openxmlformats-officedocument.obfuscatedFont"/></Types>'));
  }
  // Fichier modèle sans table des polices déclarée dans les types : rien d'autre à faire (Override inutile pour une partie existante).
  if (!/fontTable\.xml/.test(strFromU8(files['[Content_Types].xml'] ?? strToU8(''))) && !ft) {
    files['[Content_Types].xml'] = strToU8(strFromU8(files['[Content_Types].xml']!).replace('</Types>', '<Override PartName="/word/fontTable.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.fontTable+xml"/></Types>'));
  }
}

// -----------------------------------------------------------------------------
// Remplissage
// -----------------------------------------------------------------------------
export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const h = await crypto.subtle.digest('SHA-256', bytes as unknown as ArrayBuffer);
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export interface FilledFile { bytes: Uint8Array; format: FileFormat; mime: string; fileName: string }

/** Produit le document rempli. Le modèle doit correspondre exactement à
 *  l'empreinte figée dans la version (sinon refus : rien n'est substitué). */
export async function buildContractFile(doc: ContractDoc, templateBytes: Uint8Array, opts: { handFont?: Uint8Array | null; pdfText?: PdfTextReader | null } = {}): Promise<FilledFile> {
  const file = doc.template.file;
  if (!file) throw new Error('Ce contrat n’utilise pas de modèle fichier');
  if ((await sha256Hex(templateBytes)) !== file.sha256) throw new Error('Le fichier modèle ne correspond pas à celui du contrat (empreinte différente)');
  const values = tagValues(doc);
  // La signature (nom du signataire) est écrite dans une police manuscrite.
  const signer: Record<string, ContractSignature | undefined> = {
    signatureAgent: doc.signatures.find((x) => x.role === 'agent'), signaturePrefecture: doc.signatures.find((x) => x.role === 'prefecture'),
  };
  const resolve = (tag: string): Resolved => {
    const e = file.mapping[tag];
    const who = e?.source === 'champ' ? signer[e.key] : undefined;
    return who ? { hand: who.rp_name } : resolveTag(e, values);
  };
  return fillTemplateFile(templateBytes, file.format, resolve, {
    ...opts, fileName: `${doc.ref}-v${doc.version}.${file.format}`, trailer: { title: 'Attestation de signature', lines: attestation(doc) },
  });
}

/** Remplit un modèle (Word, odt, PDF à champs ou à balises dans le texte).
 *  `resolve` donne la valeur d'une balise (null : laissée telle quelle ;
 *  { hand } : écrite dans la police manuscrite). `trailer` : paragraphe ou page
 *  ajouté à la fin (attestation). */
export async function fillTemplateFile(templateBytes: Uint8Array, format: FileFormat, resolve: (tag: string) => Resolved, opts: {
  handFont?: Uint8Array | null; pdfText?: PdfTextReader | null; fileName: string; trailer?: { title: string; lines: string[] } | null;
}): Promise<FilledFile> {
  const asText = (tag: string): string | null => { const r = resolve(tag); return r == null ? null : typeof r === 'string' ? r : r.hand; };
  const fileName = opts.fileName;

  if (format === 'pdf') {
    const pdf = await PDFDocument.load(templateBytes);
    const font = await pdf.embedFont(StandardFonts.Helvetica);
    const form = pdf.getForm();
    for (const f of form.getFields()) {
      const v = asText(f.getName());
      if (v == null) continue;
      if (f instanceof PDFTextField) { if (v.includes('\n')) f.enableMultiline(); f.setText(v.split('\n').map(pdfSafe).join('\n')); }
      else if (f instanceof PDFCheckBox) { if (/^(oui|x|vrai|1|true)$/i.test(v.trim())) f.check(); else f.uncheck(); }
    }
    form.updateFieldAppearances(font);
    form.flatten();
    // Balises écrites dans le texte : masquées puis remplacées par la valeur.
    if (opts.pdfText) {
      const hits = await findPdfTextTags(templateBytes, opts.pdfText);
      let hand: PDFFont | null = null;
      const pages = pdf.getPages();
      for (const h of hits) {
        const raw = resolve(h.tag);
        if (raw == null) continue;
        const page = pages[h.page];
        if (!page) continue;
        page.drawRectangle({ x: h.x - 1, y: h.y - h.size * 0.3, width: h.width + 2, height: h.size * 1.25, color: rgb(1, 1, 1) });
        if (typeof raw !== 'string') {
          if (!hand && opts.handFont) { pdf.registerFontkit(fontkit); hand = await pdf.embedFont(opts.handFont, { subset: true }); }
          const f = hand ?? font;
          const sz = h.size * (hand ? 1.7 : 1);
          page.drawText(hand ? raw.hand : pdfSafe(raw.hand), { x: h.x, y: h.y - h.size * 0.15, size: sz, font: f, color: rgb(0.12, 0.23, 0.54) });
          continue;
        }
        // Valeur plus longue que la place disponible jusqu'au bord : police réduite.
        const lines = raw.split('\n').map(pdfSafe);
        const widest = Math.max(...lines.map((l) => font.widthOfTextAtSize(l, h.size)));
        const room = page.getWidth() - 36 - h.x;
        const sz = widest > room ? Math.max(6, h.size * (room / widest)) : h.size;
        lines.forEach((l, i) => page.drawText(l, { x: h.x, y: h.y - i * sz * 1.2, size: sz, font, color: rgb(0.05, 0.05, 0.08) }));
      }
    }
    if (opts.trailer) {
      const page = pdf.addPage([595.28, 841.89]);
      let y = 780;
      page.drawText(pdfSafe(opts.trailer.title), { x: 56, y, size: 14, font: await pdf.embedFont(StandardFonts.HelveticaBold) });
      y -= 28;
      for (const line of opts.trailer.lines) for (const l of wrap(line, font, 9, 483)) { page.drawText(l, { x: 56, y, size: 9, font, color: rgb(0.15, 0.15, 0.2) }); y -= 14; }
    }
    return { bytes: await pdf.save(), format: 'pdf', mime: FILE_MIME.pdf, fileName };
  }

  let usedHand = false;
  const resolveXml = (tag: string): Resolved => { const r = resolve(tag); if (r != null && typeof r !== 'string') usedHand = true; return r; };
  const files = openZip(templateBytes, format);
  for (const name of Object.keys(files)) {
    if (!PARTS[format].test(name)) continue;
    let xml = replaceInXml(strFromU8(files[name]!), format, resolveXml);
    const main = format === 'docx' ? name === 'word/document.xml' : name === 'content.xml';
    if (main && opts.trailer) {
      const lines = opts.trailer.lines.map(esc);
      if (format === 'docx') {
        const block = lines.map((l, i) => `<w:p><w:pPr><w:spacing w:before="${i ? 0 : 480}" w:after="0"/></w:pPr><w:r><w:rPr><w:sz w:val="16"/><w:color w:val="555555"/></w:rPr><w:t xml:space="preserve">${l}</w:t></w:r></w:p>`).join('');
        const at = xml.lastIndexOf('<w:sectPr');
        const pos = at >= 0 && at > xml.lastIndexOf('</w:p>') ? at : xml.lastIndexOf('</w:body>');
        xml = xml.slice(0, pos) + block + xml.slice(pos);
      } else {
        const pos = xml.lastIndexOf('</office:text>');
        xml = xml.slice(0, pos) + lines.map((l) => `<text:p>${l}</text:p>`).join('') + xml.slice(pos);
      }
    }
    files[name] = strToU8(xml);
  }
  if (format === 'docx' && usedHand && opts.handFont) embedFont(files, HAND_FONT.name, opts.handFont);
  const zippable: Zippable = {};
  // OpenDocument : « mimetype » en premier et non compressé.
  if (files.mimetype) zippable.mimetype = [files.mimetype, { level: 0 }];
  for (const [n, d] of Object.entries(files)) if (n !== 'mimetype') zippable[n] = d;
  return { bytes: zipSync(zippable), format, mime: FILE_MIME[format], fileName };
}
