// Générateur de documents : cases personnalisées, correspondance balise →
// valeur et remplissage du modèle (moteur partagé avec les contrats).
import { fillTemplateFile, sha256Hex, type FileFormat, type FilledFile, type PdfTextReader, type Resolved } from '@shared/contractFile.ts';
import { frDate } from '@shared/dates.ts';

export type FieldType = 'texte' | 'long' | 'date' | 'nombre' | 'liste' | 'case';
export interface DocField { key: string; label: string; type: FieldType; required?: boolean; options?: string[]; default?: string | null; hint?: string | null }
export type DocMappingEntry =
  | { source: 'champ'; key: string }
  | { source: 'auto'; key: AutoKey }
  | { source: 'fixe'; value: string }
  | { source: 'ignorer' };
export type AutoKey = 'reference' | 'titre' | 'date_du_jour' | 'auteur' | 'signature_auteur';

export interface DocTemplate { id: string; name: string; description: string | null; archived_at: string | null; created_at: string }
export interface DocTemplateVersion {
  id: string; template_id: string; version: number; format: FileFormat; path: string; file_name: string; sha256: string;
  tags: string[]; fields: DocField[]; mapping: Record<string, DocMappingEntry>; reason: string; created_at: string;
}
export interface GeneratedDoc {
  id: string; ref: string; template_id: string; version_id: string; title: string; values: Record<string, string>;
  created_by: string | null; created_by_name: string | null; created_at: string;
}

export const FIELD_TYPES: { value: FieldType; label: string }[] = [
  { value: 'texte', label: 'Texte court' }, { value: 'long', label: 'Texte long' }, { value: 'date', label: 'Date' },
  { value: 'nombre', label: 'Nombre' }, { value: 'liste', label: 'Liste de choix' }, { value: 'case', label: 'Oui / non' },
];
export const AUTO_SOURCES: { key: AutoKey; label: string }[] = [
  { key: 'reference', label: 'Référence du document (DOC-…)' }, { key: 'titre', label: 'Titre du document' },
  { key: 'date_du_jour', label: 'Date de génération' }, { key: 'auteur', label: 'Nom de l’auteur' },
  { key: 'signature_auteur', label: 'Signature manuscrite de l’auteur' },
];

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
/** Identifiant d'une case à partir de son libellé (unique parmi `taken`). */
export function fieldKey(label: string, taken: string[]): string {
  let base = norm(label).replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 36) || 'case';
  if (!/^[a-z]/.test(base)) base = `c_${base}`.slice(0, 36);
  let k = base; let i = 2;
  while (taken.includes(k)) k = `${base}_${i++}`;
  return k;
}
/** Libellé lisible tiré d'une balise : « {{date_rdv}} » → « Date rdv ». */
export function labelFromTag(tag: string): string {
  const bare = tag.replace(/^[{[«<\s]+|[}\]»>\s]+$/g, '').replace(/[_.-]+/g, ' ').trim();
  const s = bare.toLowerCase();
  return s ? s[0]!.toUpperCase() + s.slice(1) : 'Nouvelle case';
}
/** Correspondance proposée pour une balise : la case de même nom, sinon rien. */
export function suggestLink(tag: string, fields: DocField[]): DocMappingEntry {
  const bare = norm(tag.replace(/^[{[«<\s]+|[}\]»>\s]+$/g, '')).replace(/[^a-z0-9]/g, '');
  const f = fields.find((x) => norm(x.key).replace(/[^a-z0-9]/g, '') === bare || norm(x.label).replace(/[^a-z0-9]/g, '') === bare);
  if (f) return { source: 'champ', key: f.key };
  const auto: Record<string, AutoKey> = { ref: 'reference', reference: 'reference', titre: 'titre', date: 'date_du_jour', datedujour: 'date_du_jour', auteur: 'auteur', signature: 'signature_auteur' };
  return auto[bare] ? { source: 'auto', key: auto[bare]! } : { source: 'ignorer' };
}

/** Erreurs de configuration (mêmes règles que le serveur). */
export function templateErrors(fields: DocField[], mapping: Record<string, DocMappingEntry>, tags: string[]): string[] {
  const e: string[] = [];
  const keys = new Set<string>();
  for (const f of fields) {
    if (!f.label.trim()) e.push('Une case n’a pas de libellé');
    if (keys.has(f.key)) e.push(`Deux cases ont le même identifiant (${f.key})`);
    keys.add(f.key);
    if (f.type === 'liste' && !(f.options ?? []).some((o) => o.trim())) e.push(`La liste « ${f.label} » n’a aucun choix`);
    if (!Object.values(mapping).some((m) => m.source === 'champ' && m.key === f.key)) e.push(`La case « ${f.label || f.key} » n’est liée à aucune balise du document`);
  }
  if (!tags.length) e.push('Aucune balise détectée dans le document');
  if (!Object.values(mapping).some((m) => m.source !== 'ignorer')) e.push('Liez au moins une balise');
  return e;
}

/** Valeur affichée dans le document. */
export function displayValue(f: DocField, raw: string | undefined): string {
  const v = (raw ?? '').trim();
  if (!v) return '';
  if (f.type === 'date') return frDate(v);
  if (f.type === 'nombre') { const n = Number(v.replace(',', '.')); return Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 }).format(n).replace(/[\u202f\u00a0]/g, ' ') : v; }
  if (f.type === 'case') return v === 'oui' ? 'Oui' : 'Non';
  return v;
}

export function resolver(version: Pick<DocTemplateVersion, 'fields' | 'mapping'>, doc: Pick<GeneratedDoc, 'ref' | 'title' | 'values' | 'created_by_name' | 'created_at'>) {
  return (tag: string): Resolved => {
    const e = version.mapping[tag];
    if (!e || e.source === 'ignorer') return null;
    if (e.source === 'fixe') return e.value;
    if (e.source === 'auto') {
      switch (e.key) {
        case 'reference': return doc.ref;
        case 'titre': return doc.title;
        case 'date_du_jour': return frDate(doc.created_at);
        case 'auteur': return doc.created_by_name ?? '';
        case 'signature_auteur': return doc.created_by_name ? { hand: doc.created_by_name } : '';
      }
    }
    const f = version.fields.find((x) => x.key === e.key);
    return f ? displayValue(f, doc.values[f.key]) : '';
  };
}

/** Document rempli, à partir du fichier figé de la version. */
export async function buildGeneratedFile(version: DocTemplateVersion, doc: Pick<GeneratedDoc, 'ref' | 'title' | 'values' | 'created_by_name' | 'created_at'>,
  templateBytes: Uint8Array, opts: { handFont?: Uint8Array | null; pdfText?: PdfTextReader | null } = {}): Promise<FilledFile> {
  if ((await sha256Hex(templateBytes)) !== version.sha256) throw new Error('Le fichier modèle ne correspond pas à celui de la version (empreinte différente)');
  return fillTemplateFile(templateBytes, version.format, resolver(version, doc), { ...opts, fileName: `${doc.ref}.${version.format}`, trailer: null });
}

/** Valeurs d'exemple pour l'aperçu d'un modèle. */
export function sampleValues(fields: DocField[]): Record<string, string> {
  return Object.fromEntries(fields.map((f) => [f.key, f.default?.trim() || (f.type === 'date' ? '2026-12-01' : f.type === 'nombre' ? '1234' : f.type === 'liste' ? (f.options?.[0] ?? '') : f.type === 'case' ? 'oui' : `[${f.label}]`)]));
}
