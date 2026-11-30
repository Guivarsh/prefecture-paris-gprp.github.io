// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { buildContractFile, detectTags, obfuscateFont, sha256Hex } from '@shared/contractFile.ts';
import type { ContractDoc } from '@shared/contract.ts';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
const { officialMapping } = await import('./officialTemplate');
const { formPlan } = await import('./ContractForm');

const bytes = new Uint8Array(readFileSync('public/modeles/contrat-de-travail.docx'));

describe('contrat de travail officiel', () => {
  it('chaque balise du modèle est rapprochée d’une information', async () => {
    const tags = await detectTags(bytes, 'docx');
    const m = officialMapping(tags);
    const keys = Object.fromEntries(Object.entries(m).map(([t, e]) => [t, e.source === 'champ' ? e.key : e.source]));
    expect(keys).toMatchObject({
      '{{reference}}': 'ref', '{{nom}}': 'nom', '{{naissance)}}': 'naissance', '{{adresse}}': 'adresse', '{{telephone}}': 'telephone',
      '{{email}}': 'email', '{{poste}}': 'poste', '{{service}}': 'service', '{{superieur}}': 'superieur', '{{datefonction}}': 'priseFonctions',
      '{{taux}}': 'taux', '{{duree}}': 'heures', '{{datesignature}}': 'dateSignature', '[insérer réponse]': 'dateSignature', '{{signature}}': 'signatureAgent',
    });
    // Formulaire : ce qui est à saisir, ce qui est automatique.
    const plan = formPlan(m, false);
    expect(plan.keys).toEqual(expect.arrayContaining(['nom', 'naissance', 'adresse', 'telephone', 'email', 'poste', 'service', 'superieur', 'priseFonctions', 'taux', 'heures', 'dateSignature', 'type']));
    expect(plan.keys).not.toContain('objet');
    expect(plan.auto).toEqual(expect.arrayContaining(['ref', 'signatureAgent']));
  });

  it('le document rempli ne contient plus de balise', async () => {
    const tags = await detectTags(bytes, 'docx');
    const doc: ContractDoc = {
      ref: 'CT-TEST01', kind: 'contrat', version: 1, status: 'a_signer', content_hash: 'a'.repeat(64),
      data: { nom: 'Jean DUPONT', naissance: '1990-05-01', adresse: '12 rue de Rivoli', telephone: '555-0100', email: 'jean@exemple.rp', type: 'CDI',
        poste: 'Agent de sécurité', service: 'SDLP', superieur: 'Louis MARTIN', priseFonctions: '2026-12-01', taux: 3300, heures: 20, dateSignature: '2026-11-30' },
      template: { fields: {}, articles: [], file: { version_id: 'v', name: 'Contrat de travail', format: 'docx', path: 'p', sha256: await sha256Hex(bytes), mapping: officialMapping(tags) } },
      signatures: [],
    };
    const out = await buildContractFile(doc, bytes);
    const xml = strFromU8(unzipSync(out.bytes)['word/document.xml']!);
    const text = xml.replace(/<[^>]+>/g, '');
    expect(text).not.toMatch(/\{\{|\}\}|\[insérer/);
    for (const v of ['CT-TEST01', 'Jean DUPONT', '01/05/1990', '12 rue de Rivoli', 'Agent de sécurité', 'SDLP', 'Louis MARTIN', '01/12/2026', '3', '30/11/2026']) expect(text).toContain(v);
    expect(text).toContain('fixée à 20 heures par semaine');
  });

  it('signature écrite à la main : police manuscrite intégrée au fichier Word', async () => {
    const tags = await detectTags(bytes, 'docx');
    const font = new Uint8Array(readFileSync('public/fonts/DancingScript-Regular.ttf'));
    const doc: ContractDoc = {
      ref: 'CT-TEST02', kind: 'contrat', version: 1, status: 'signe_agent', content_hash: 'a'.repeat(64),
      data: { nom: 'Jean DUPONT', type: 'CDI', poste: 'Agent' },
      template: { fields: {}, articles: [], file: { version_id: 'v', name: 'Contrat de travail', format: 'docx', path: 'p', sha256: await sha256Hex(bytes), mapping: officialMapping(tags) } },
      signatures: [{ role: 'agent', rp_name: 'Jean Dupont', discord_id: '400000000000000081', signer_quality: 'Agent', signed_at: '2026-11-30T20:00:00Z', content_hash: 'a'.repeat(64) }],
    };
    const files = unzipSync((await buildContractFile(doc, bytes, { handFont: font })).bytes);
    const xml = strFromU8(files['word/document.xml']!);
    expect(xml).toMatch(/<w:rFonts w:ascii="Dancing Script"[^>]*\/>[\s\S]{0,200}<w:t xml:space="preserve">Jean Dupont<\/w:t>/);
    expect(xml).toContain('30/11/2026 à 21:00');
    const ft = strFromU8(files['word/fontTable.xml']!);
    expect(ft).toMatch(/<w:font w:name="Dancing Script">[\s\S]*<w:embedRegular r:id="rIdHandFont1" w:fontKey="\{[0-9A-F-]+\}"\/>/);
    expect(strFromU8(files['word/_rels/fontTable.xml.rels']!)).toContain('Target="fonts/hand-signature.odttf"');
    expect(strFromU8(files['[Content_Types].xml']!)).toContain('Extension="odttf"');
    const key = /w:fontKey="(\{[^"]+\})"/.exec(ft)![1]!;
    expect(obfuscateFont(files['word/fonts/hand-signature.odttf']!, key)).toEqual(font);
    // Sans signature : texte d'attente, aucune police ajoutée.
    const unsigned = unzipSync((await buildContractFile({ ...doc, signatures: [] }, bytes, { handFont: font })).bytes);
    expect(unsigned['word/fonts/hand-signature.odttf']).toBeUndefined();
    expect(strFromU8(unsigned['word/document.xml']!)).toContain('En attente de signature');
  });
});
