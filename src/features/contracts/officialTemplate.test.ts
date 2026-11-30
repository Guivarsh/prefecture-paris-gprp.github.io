// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { buildContractFile, detectTags, sha256Hex } from '@shared/contractFile.ts';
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
    for (const v of ['CT-TEST01', 'Jean DUPONT', '1 mai 1990', '12 rue de Rivoli', 'Agent de sécurité', 'SDLP', 'Louis MARTIN', '1 décembre 2026', '3', '30 novembre 2026']) expect(text).toContain(v);
    expect(text).toContain('fixée à 20 heures par semaine');
  });
});
