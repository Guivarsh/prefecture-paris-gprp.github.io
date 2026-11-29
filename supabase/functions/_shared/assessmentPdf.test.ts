import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { assessmentPath, buildAssessmentPdf, pdfSafe, type AssessmentForPdf } from './assessmentPdf';

const a: AssessmentForPdf = {
  ref: 'BI-ABCDEF', version: 1, amount: 543893, issued_at: '2026-11-18T15:24:38Z', due_at: '2026-11-20T15:24:38Z', status: 'a_payer',
  company_id: '00000000-0000-0000-0000-000000000001',
  snapshot: {
    company: { code: 'ENT-000001', name: 'Société Générale d’Électricité' },
    declaration: {
      ref: 'DF-ABCDEF', period: '2026-S46', ca: 3087805, charges: 1211373, masse: 674998, resultat: 1201434, impot_brut: 431245, impot: 431245,
      cotisations_brutes: 63203, cotisations: 63203, maj_pct: 10, majoration: 49445, credit: 0, total: 543893, late: true, rectificative: false,
      version: 1, declarant_name: 'Déclarant', exoneration: null,
      detail: { cotBase: 'individuel',
        is: [{ de: 0, a: 20000, base: 20000, taux: 0, montant: 0 }, { de: 1000000, a: null, base: 201434, taux: 45, montant: 90645 }],
        cot: Array.from({ length: 60 }, (_, i) => ({ de: i, a: i + 1, base: 1, taux: 10, montant: 0, libelle: 'Surtaxe infraction' })) },
    },
  },
};

describe('PDF du bulletin d’imposition', () => {
  it('produit un PDF valide, paginé, avec métadonnées', async () => {
    const bytes = await buildAssessmentPdf(a);
    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe('%PDF-');
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThan(1);
    expect(doc.getTitle()).toBe("Bulletin d'imposition BI-ABCDEF");
  });
  it('normalise les caractères non encodables', () => expect(pdfSafe('1 000 → ∞ ’')).toBe("1 000 -> illimité '"));
  it('chemin d’archivage versionné rattaché à company_id', () =>
    expect(assessmentPath(a)).toBe('00000000-0000-0000-0000-000000000001/bulletins/BI-ABCDEF-v1.pdf'));
});
