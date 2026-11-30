// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { strFromU8, unzipSync } from 'fflate';
import { detectTags, sha256Hex } from '@shared/contractFile.ts';
import { buildGeneratedFile, fieldKey, labelFromTag, resolver, suggestLink, templateErrors, type DocField, type DocTemplateVersion } from './engine';

const fields: DocField[] = [
  { key: 'nom', label: 'Nom', type: 'texte', required: true },
  { key: 'date_rdv', label: 'Date du rendez-vous', type: 'date' },
  { key: 'montant', label: 'Montant', type: 'nombre' },
  { key: 'urgent', label: 'Urgent', type: 'case' },
];

describe('générateur de documents', () => {
  it('identifiants et libellés', () => {
    expect(fieldKey('Date du rendez-vous', [])).toBe('date_du_rendez_vous');
    expect(fieldKey('Nom', ['nom'])).toBe('nom_2');
    expect(fieldKey('2e adresse', [])).toBe('c_2e_adresse');
    expect(labelFromTag('{{date_rdv}}')).toBe('Date rdv');
    expect(suggestLink('{{Nom}}', fields)).toEqual({ source: 'champ', key: 'nom' });
    expect(suggestLink('[REFERENCE]', fields)).toEqual({ source: 'auto', key: 'reference' });
    expect(suggestLink('{{autre}}', fields)).toEqual({ source: 'ignorer' });
  });
  it('chaque case doit être liée à une balise', () => {
    expect(templateErrors(fields, { '{{nom}}': { source: 'champ', key: 'nom' } }, ['{{nom}}'])).toEqual([
      'La case « Date du rendez-vous » n’est liée à aucune balise du document', 'La case « Montant » n’est liée à aucune balise du document',
      'La case « Urgent » n’est liée à aucune balise du document']);
    expect(templateErrors([{ key: 'l', label: 'Liste', type: 'liste', options: [' '] }], { '{{l}}': { source: 'champ', key: 'l' } }, ['{{l}}'])).toContain('La liste « Liste » n’a aucun choix');
  });
  it('valeurs affichées : dates jj/mm/aaaa, nombres, oui/non, automatiques', () => {
    const r = resolver({ fields, mapping: { a: { source: 'champ', key: 'date_rdv' }, b: { source: 'champ', key: 'montant' }, c: { source: 'champ', key: 'urgent' },
      d: { source: 'auto', key: 'reference' }, e: { source: 'auto', key: 'signature_auteur' }, f: { source: 'fixe', value: 'Préfecture' }, g: { source: 'ignorer' }, h: { source: 'champ', key: 'nom' } } },
    { ref: 'DOC-1', title: 'T', values: { date_rdv: '2026-12-02', montant: '1234.5', urgent: 'oui' }, created_by_name: 'Camille Durand', created_at: '2026-11-30T10:00:00Z' });
    expect([r('a'), r('b'), r('c'), r('d'), r('e'), r('f'), r('g'), r('h'), r('absente')]).toEqual(['02/12/2026', '1 234,5', 'Oui', 'DOC-1', { hand: 'Camille Durand' }, 'Préfecture', null, '', null]);
  });
  it('document Word rempli avec des cases personnalisées', async () => {
    const bytes = new Uint8Array(readFileSync('public/modeles/contrat-de-travail.docx'));
    const tags = await detectTags(bytes, 'docx');
    const version: DocTemplateVersion = {
      id: 'v', template_id: 't', version: 1, format: 'docx', path: 'p', file_name: 'x.docx', sha256: await sha256Hex(bytes), tags, reason: '', created_at: '',
      fields: [{ key: 'qui', label: 'Qui', type: 'texte' }, { key: 'quand', label: 'Quand', type: 'date' }],
      mapping: { '{{nom}}': { source: 'champ', key: 'qui' }, '{{datefonction}}': { source: 'champ', key: 'quand' }, '{{reference}}': { source: 'auto', key: 'reference' },
        '{{signature}}': { source: 'auto', key: 'signature_auteur' }, '{{poste}}': { source: 'fixe', value: 'Poste fixe' } },
    };
    const out = await buildGeneratedFile(version, { ref: 'DOC-ABC', title: 'Essai', values: { qui: 'Louise Martin', quand: '2026-12-24' }, created_by_name: 'Camille Durand', created_at: '2026-11-30T10:00:00Z' }, bytes);
    const xml = strFromU8(unzipSync(out.bytes)['word/document.xml']!);
    const text = xml.replace(/<[^>]+>/g, '');
    for (const v of ['DOC-ABC', 'Louise Martin', '24/12/2026', 'Poste fixe', 'Camille Durand', '{{email}}']) expect(text).toContain(v);
    expect(text).not.toContain('Attestation de signature');
    await expect(buildGeneratedFile({ ...version, sha256: '0'.repeat(64) }, { ref: 'x', title: 'x', values: {}, created_by_name: null, created_at: '2026-11-30T10:00:00Z' }, bytes)).rejects.toThrow(/empreinte/);
  });
});
