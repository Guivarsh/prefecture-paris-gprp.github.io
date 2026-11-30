import type { MappingEntry } from '@shared/contract.ts';
import { detectTags, FILE_MIME, sha256Hex, suggestMapping } from '@shared/contractFile.ts';
import { supabase } from '@/lib/supabase';
import { unwrap } from '@/lib/useQuery';

/** Contrat de travail officiel (Word à balises), fourni avec le site. */
export const OFFICIAL_NAME = 'Contrat de travail';
export const OFFICIAL_FILE = 'contrat-de-travail.docx';

/** Balises dont le sens ne se devine pas au nom (le reste : rapprochement automatique). */
export const OFFICIAL_OVERRIDES: Record<string, MappingEntry> = {
  '{{duree}}': { source: 'champ', key: 'heures' },
  '[insérer réponse]': { source: 'champ', key: 'dateSignature' },
};

export function officialMapping(tags: string[]): Record<string, MappingEntry> {
  return Object.fromEntries(tags.map((t) => [t, OFFICIAL_OVERRIDES[t] ?? suggestMapping(t)]));
}

/** Installe (ou met à jour) le modèle officiel ; renvoie l'identifiant de la version publiée. */
export async function installOfficialTemplate(existingTemplateId?: string | null): Promise<string> {
  const res = await fetch(`${import.meta.env.BASE_URL}modeles/${OFFICIAL_FILE}`);
  if (!res.ok) throw new Error(`Modèle officiel introuvable sur le site (HTTP ${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  const tags = await detectTags(bytes, 'docx');
  const path = `modeles/${crypto.randomUUID()}.docx`;
  const up = await supabase.storage.from('contract-templates').upload(path, bytes, { contentType: FILE_MIME.docx, upsert: false });
  if (up.error) throw up.error;
  return unwrap(await supabase.rpc('contract_file_template_save', {
    p_template: existingTemplateId ?? null, p_name: OFFICIAL_NAME, p_path: path, p_file_name: OFFICIAL_FILE, p_sha256: await sha256Hex(bytes),
    p_tags: tags, p_mapping: officialMapping(tags), p_defaults: {}, p_reason: 'Modèle officiel du contrat de travail (fourni avec le site)',
  })) as string;
}
