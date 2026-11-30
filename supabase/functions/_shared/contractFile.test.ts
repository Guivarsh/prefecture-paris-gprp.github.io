// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { buildContractFile, detectTags, formatOf, saisieKey, sha256Hex, suggestMapping } from './contractFile';
import type { ContractDoc, FileTemplateRef } from './contract';

const docxXml = '<?xml version="1.0"?><w:document xmlns:w="w"><w:body>'
  + '<w:p><w:r><w:t>Entre l’employeur et </w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>{{</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t>nom}}</w:t></w:r><w:r><w:t>, poste «Poste».</w:t></w:r></w:p>'
  + '<w:p><w:r><w:t xml:space="preserve">Taux : [TAUX] € — prime {prime} — signé : {{signatureAgent}} &amp; [[inconnu]]</w:t></w:r></w:p>'
  + '<w:sectPr/></w:body></w:document>';
const docx = zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'word/document.xml': strToU8(docxXml), 'word/header1.xml': strToU8('<w:hdr xmlns:w="w"><w:p><w:r><w:t>Réf. {{ref}}</w:t></w:r></w:p></w:hdr>') });
const odt = zipSync({ mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
  'content.xml': strToU8('<office:document-content><office:body><office:text><text:p>Agent : <text:span>{{no</text:span>m}}</text:p><text:p>Horaires {{horaires}}</text:p></office:text></office:body></office:document-content>'),
  'styles.xml': strToU8('<office:document-styles/>') });

const mapping: FileTemplateRef['mapping'] = {
  '{{nom}}': { source: 'champ', key: 'nom' }, '«Poste»': { source: 'champ', key: 'poste' }, '[TAUX]': { source: 'champ', key: 'taux' },
  '{prime}': { source: 'saisie', key: 'x_prime', label: 'Prime' }, '{{signatureAgent}}': { source: 'champ', key: 'signatureAgent' },
  '[[inconnu]]': { source: 'ignorer' }, '{{ref}}': { source: 'champ', key: 'ref' }, '{{horaires}}': { source: 'fixe', value: '21H – 23H\nlundi au vendredi' },
};
const doc = (format: FileTemplateRef['format'], sha: string): ContractDoc => ({
  ref: 'CT-ABC', kind: 'contrat', version: 1, status: 'signe_agent', content_hash: 'f'.repeat(64),
  data: { nom: 'Amine KADER', poste: 'Agent <sécurité>', taux: 3300, x_prime: '200 €' },
  template: { fields: { equipements: 'Badge' }, articles: [], file: { version_id: 'v', name: 'Modèle', format, path: 'p', sha256: sha, mapping } },
  signatures: [{ role: 'agent', rp_name: 'Amine Kader', discord_id: '400000000000000005', signer_quality: 'Agent', signed_at: '2026-11-29T20:00:00Z', content_hash: 'f'.repeat(64) }],
});

describe('modèles Word', () => {
  it('détecte les balises, même coupées par la mise en forme', async () => {
    expect((await detectTags(docx, 'docx')).sort()).toEqual(['[TAUX]', '[[inconnu]]', '{prime}', '{{nom}}', '{{ref}}', '{{signatureAgent}}', '«Poste»'].sort());
  });
  it('remplit le document, échappe le XML, conserve les balises ignorées et ajoute l’attestation', async () => {
    const out = await buildContractFile(doc('docx', await sha256Hex(docx)), docx);
    const xml = strFromU8(unzipSync(out.bytes)['word/document.xml']!);
    expect(xml).toContain('<w:b/></w:rPr><w:t xml:space="preserve">Amine KADER</w:t>');
    expect(xml).toContain('Agent &lt;sécurité&gt;');
    expect(xml).toContain('Taux : 3 300 €'.replace(' ', new Intl.NumberFormat('fr-FR').format(3300).slice(1, 2)));
    expect(xml).toContain('prime 200 €');
    expect(xml).toContain('signé : </w:t></w:r><w:r><w:rPr><w:rFonts w:ascii="Dancing Script"'); expect(xml).toContain('>Amine Kader</w:t></w:r><w:r><w:t xml:space="preserve"> &amp; [[inconnu]]');
    expect(xml).toContain('Attestation de signature — CT-ABC');
    expect(xml.indexOf('Attestation')).toBeLessThan(xml.indexOf('<w:sectPr'));
    expect(strFromU8(unzipSync(out.bytes)['word/header1.xml']!)).toContain('Réf. CT-ABC');
    expect(out.fileName).toBe('CT-ABC-v1.docx');
  });
  it('refuse un modèle dont l’empreinte ne correspond pas', async () => {
    await expect(buildContractFile(doc('docx', '0'.repeat(64)), docx)).rejects.toThrow(/empreinte/);
  });
});

describe('modèles OpenDocument', () => {
  it('remplit le texte, gère les retours à la ligne, garde mimetype en premier', async () => {
    expect((await detectTags(odt, 'odt')).sort()).toEqual(['{{horaires}}', '{{nom}}']);
    const out = await buildContractFile(doc('odt', await sha256Hex(odt)), odt);
    const files = unzipSync(out.bytes);
    expect(Object.keys(files)[0]).toBe('mimetype');
    const xml = strFromU8(files['content.xml']!);
    expect(xml).toContain('Agent : <text:span>Amine KADER</text:span>');
    expect(xml).toContain('21H – 23H<text:line-break/>lundi au vendredi');
  });
  it('rejette un fichier qui n’est pas un document', async () => {
    await expect(detectTags(strToU8('pas un zip'), 'odt')).rejects.toThrow(/illisible|valide/);
  });
});

describe('modèles PDF à champs', () => {
  it('détecte et remplit les champs puis aplatit le formulaire', async () => {
    const src = await PDFDocument.create();
    const page = src.addPage();
    const f = src.getForm();
    f.createTextField('nom').addToPage(page, { x: 50, y: 700 });
    f.createTextField('[TAUX]').addToPage(page, { x: 50, y: 650 });
    const bytes = await src.save();
    expect((await detectTags(bytes, 'pdf')).sort()).toEqual(['[TAUX]', 'nom']);
    const d = doc('pdf', await sha256Hex(bytes));
    d.template.file!.mapping = { nom: { source: 'champ', key: 'nom' }, '[TAUX]': { source: 'champ', key: 'taux' } };
    const out = await buildContractFile(d, bytes);
    const res = await PDFDocument.load(out.bytes);
    expect(res.getForm().getFields()).toHaveLength(0);
    expect(res.getPageCount()).toBe(2);
  });
});

it('utilitaires', () => {
  expect(formatOf('Contrat.DOCX')).toBe('docx');
  expect(formatOf('a.doc')).toBeNull();
  expect(suggestMapping('{{Nom}}')).toEqual({ source: 'champ', key: 'nom' });
  expect(suggestMapping('«Taux horaire»')).toEqual({ source: 'champ', key: 'taux' });
  expect(suggestMapping('[XYZ]')).toEqual({ source: 'ignorer' });
  expect(saisieKey('Prime d’ancienneté')).toBe('x_prime_d_anciennete');
});
