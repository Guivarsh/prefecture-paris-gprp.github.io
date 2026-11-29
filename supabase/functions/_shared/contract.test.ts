import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildContractPdf, contractPath, fillTemplate, renderContract, type ContractDoc } from './contract';

const template = {
  fields: { lieu: 'La préfecture de Paris', byNom: 'X', duree: 'Temps Plein', essai: 'Une semaine', ville: 'Paris', qualite: 'Directeur des Ressources Humaines',
    fonction: 'Secrétaire général', horaires: '21H – 23H', signature: '', versement: 'Dimanche de chaque semaine', equipements: 'Badge\nTablette',
    exemplaires: 'triple exemplaire', denomination: 'Préfecture', representant: 'Mathys Marquina', renouvellement: 'réussite dans l’emploi' },
  articles: [{ titre: 'Article 1', texte: '{{nom}} est engagé comme {{poste}} le {{priseFonctions}} à {{duree}}{{finTexte}}, équipements : {{equipements}}. Taux {{taux}} €. Inconnu : {{superieur}}.' }],
};
const doc: ContractDoc = { ref: 'CT-ABCDEF', kind: 'contrat', version: 2, status: 'signe', template, content_hash: 'a'.repeat(64),
  data: { nom: 'Amine KADER', poste: 'Agent', priseFonctions: '2026-11-21', taux: 3300, type: 'CDI' },
  signatures: [{ role: 'agent', rp_name: 'Amine KADER', discord_id: '400000000000000005', signer_quality: 'Agent', signed_at: '2026-11-22T09:53:31Z', content_hash: 'a'.repeat(64) }] };

describe('contrat', () => {
  it('remplit les variables avec les données puis le modèle', () => {
    expect(fillTemplate(template.articles[0]!.texte, doc.data, template.fields)).toBe(
      'Amine KADER est engagé comme Agent le 21 novembre 2026 à Temps Plein, équipements : Badge, Tablette. Taux 3 300 €. Inconnu : ….');
  });
  it('ajoute la date de fin pour un contrat à durée déterminée', () =>
    expect(fillTemplate('{{finTexte}}', { fin: '2026-12-31' }, {})).toBe(' jusqu’au 31 décembre 2026'));
  it('un avenant affiche son objet', () => expect(renderContract({ ...doc, kind: 'avenant', data: { ...doc.data, objet: 'Promotion' } }).articles[1]!.texte).toBe('Promotion'));
  it('produit un PDF valide avec signatures et empreinte', async () => {
    const bytes = await buildContractPdf(doc);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toBe('Contrat de travail CT-ABCDEF');
    expect(pdf.getPageCount()).toBe(1);
  });
  it('chemin d’archivage rattaché à l’agent et versionné', () =>
    expect(contractPath('agent-1', 'CT-ABCDEF', 2, true)).toBe('agent-1/contrats/CT-ABCDEF-v2-signe.pdf'));
});
