import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { buildPayslipPdf, payslipPath, type PayslipForPdf } from './payslipPdf';

const p: PayslipForPdf = { ref: 'BP-ABCDEF', version: 2, period: '2026-S47', status: 'paye', amount: 49950, validated_at: '2026-11-23T09:00:00Z',
  validated_by_name: 'Responsable paie', paid_at: '2026-11-29T20:00:00Z', correction_reason: 'Heure oubliée', agent_id: 'agent-1',
  snapshot: { agent: { nom: 'Amine KADER', matricule: 'AG-000002', discordId: '1', grade: 'Agent service de la protection', service: 'SDLP' },
    debut: '2026-11-16', fin: '2026-11-22', heures: 14, heuresPayees: 14, plafondHeures: 20, taux: 3300, tauxSource: 'grade Agent service de la protection',
    salaire: 46200, prime: 3750, primeNom: 'Présence moyenne', bonus: 0, bonusMotif: null, retenues: [], totalRetenues: 0, brut: 49950,
    plafonne: false, payeMax: 100000, regles: 1 } };

describe('bulletin de paie PDF', () => {
  it('produit un PDF valide depuis l’instantané', async () => {
    const pdf = await PDFDocument.load(await buildPayslipPdf(p));
    expect(pdf.getTitle()).toBe('Bulletin de paie BP-ABCDEF 2026-S47');
  });
  it('archivage par agent et par version', () => expect(payslipPath(p)).toBe('agent-1/bulletins/BP-ABCDEF-v2.pdf'));
});
