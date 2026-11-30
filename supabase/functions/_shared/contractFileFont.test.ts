// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { buildContractFile, detectTags, obfuscateFont, sha256Hex, suggestMapping } from './contractFile';
import type { ContractDoc } from './contract';

const bytes = new Uint8Array(readFileSync('public/modeles/contrat-de-travail.docx'));
const font = new Uint8Array(readFileSync('public/fonts/DancingScript-Regular.ttf'));

describe('modèle Word : signature manuscrite', () => {
  it('police manuscrite intégrée au fichier Word', async () => {
    const tags = await detectTags(bytes, 'docx');
    const mapping = Object.fromEntries(tags.map((t) => [t, suggestMapping(t)]));
    const doc: ContractDoc = {
      ref: 'CT-TEST02', kind: 'contrat', version: 1, status: 'signe_agent', content_hash: 'a'.repeat(64),
      data: { nom: 'Jean DUPONT', type: 'CDI', poste: 'Agent' },
      template: { fields: {}, articles: [], file: { version_id: 'v', name: 'Contrat', format: 'docx', path: 'p', sha256: await sha256Hex(bytes), mapping } },
      signatures: [{ role: 'agent', rp_name: 'Jean Dupont', discord_id: '400000000000000081', signer_quality: 'Agent', signed_at: '2026-11-30T20:00:00Z', content_hash: 'a'.repeat(64) }],
    };
    const files = unzipSync((await buildContractFile(doc, bytes, { handFont: font })).bytes);
    expect(strFromU8(files['word/document.xml']!)).toMatch(/<w:rFonts w:ascii="Dancing Script"[^>]*\/>[\s\S]{0,200}<w:t xml:space="preserve">Jean Dupont<\/w:t>/);
    const ft = strFromU8(files['word/fontTable.xml']!);
    const key = /w:fontKey="(\{[^"]+\})"/.exec(ft)![1]!;
    expect(obfuscateFont(files['word/fonts/hand-signature.odttf']!, key)).toEqual(font);
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('Extension="odttf"');
  });
});
