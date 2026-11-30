// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildContractFile, detectTags, findPdfTextTags, sha256Hex, type PdfTextReader } from '@shared/contractFile.ts';
import type { ContractDoc } from '@shared/contract.ts';

vi.mock('@/lib/supabase', () => ({ supabase: {} }));
vi.mock('@/lib/pdfjs', () => ({ loadPdfText: async () => null }));
const { officialMapping } = await import('./officialTemplate');
const { formPlan } = await import('./ContractForm');
const pdfText = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as unknown as PdfTextReader;

const bytes = new Uint8Array(readFileSync('public/modeles/contrat-de-travail.pdf'));
const font = new Uint8Array(readFileSync('public/fonts/DancingScript-Regular.ttf'));

async function textOf(pdf: Uint8Array): Promise<string> {
  const doc = await pdfText.getDocument({ data: pdf.slice(), verbosity: 0 }).promise;
  let out = '';
  for (let p = 1; p <= doc.numPages; p++) out += (await (await doc.getPage(p)).getTextContent()).items.map((i) => (i as { str: string }).str).join(' ') + '\n';
  return out;
}

describe('contrat de travail officiel (PDF à balises)', () => {
  it('chaque balise du texte est repérée, même coupée en morceaux, et rapprochée d’une information', async () => {
    const tags = await detectTags(bytes, 'pdf', { pdfText });
    const m = officialMapping(tags);
    const keys = Object.fromEntries(Object.entries(m).map(([t, e]) => [t, e.source === 'champ' ? e.key : e.source]));
    expect(keys).toMatchObject({
      '{{reference}}': 'ref', '{{nom}}': 'nom', '{{naissance)}}': 'naissance', '{{adresse}}': 'adresse', '{{telephone}}': 'telephone',
      '{{email}}': 'email', '{{poste}}': 'poste', '{{service}}': 'service', '{{superieur}}': 'superieur', '{{datefonction}}': 'priseFonctions',
      '{{taux}}': 'taux', '{{duree}}': 'heures', '{{datesignature}}': 'dateSignature', '[insérer réponse]': 'dateSignature', '{{signature}}': 'signatureAgent',
    });
    const hits = await findPdfTextTags(bytes, pdfText);
    expect(hits.filter((h) => h.tag === '{{nom}}').map((h) => h.page)).toEqual([0, 3]);
    const plan = formPlan(m, false);
    expect(plan.keys).toEqual(expect.arrayContaining(['nom', 'naissance', 'adresse', 'telephone', 'email', 'poste', 'service', 'superieur', 'priseFonctions', 'taux', 'heures', 'dateSignature', 'type']));
    expect(plan.auto).toEqual(expect.arrayContaining(['ref', 'signatureAgent']));
  });

  it('le PDF rempli porte les valeurs et la signature manuscrite', async () => {
    const tags = await detectTags(bytes, 'pdf', { pdfText });
    const doc: ContractDoc = {
      ref: 'CT-TEST01', kind: 'contrat', version: 1, status: 'signe_agent', content_hash: 'a'.repeat(64),
      data: { nom: 'Jean DUPONT', naissance: '1990-05-01', adresse: '12 rue de Rivoli', telephone: '555-0100', email: 'jean@exemple.rp', type: 'CDI',
        poste: 'Agent de sécurité', service: 'SDLP', superieur: 'Louis MARTIN', priseFonctions: '2026-12-01', taux: 3300, heures: 20, dateSignature: '2026-11-30' },
      template: { fields: {}, articles: [], file: { version_id: 'v', name: 'Contrat de travail', format: 'pdf', path: 'p', sha256: await sha256Hex(bytes), mapping: officialMapping(tags) } },
      signatures: [{ role: 'agent', rp_name: 'Jean Dupont', discord_id: '400000000000000081', signer_quality: 'Agent', signed_at: '2026-11-30T20:00:00Z', content_hash: 'a'.repeat(64) }],
    };
    const out = await buildContractFile(doc, bytes, { handFont: font, pdfText });
    expect(out.format).toBe('pdf');
    const text = await textOf(out.bytes);
    for (const v of ['CT-TEST01', 'Jean DUPONT', '01/05/1990', '12 rue de Rivoli', '555-0100', 'Agent de sécurité', 'SDLP', 'Louis MARTIN', '01/12/2026', '3 300', '30/11/2026', 'Jean Dupont', 'Attestation de signature']) {
      expect(text).toContain(v);
    }
  });
});
