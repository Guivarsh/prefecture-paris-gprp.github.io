import { deadlineLabel, diffParams, exemptionSchedule, validateBareme, validateParams, type TaxParams } from './rules';

const base: TaxParams = {
  baremeIS: [{ taux: 0, jusqua: 20000, libelle: '' }, { taux: 17, jusqua: 100000, libelle: '' }, { taux: 45, jusqua: null, libelle: '' }],
  baremeCot: [{ taux: 0, jusqua: 20000, libelle: '' }, { taux: 80, jusqua: null, libelle: 'Surtaxe infraction' }],
  baremeCotBase: 'individuel', majoration: 10, majorationOffice: 40, delaiJours: 2, delaiPaiementJours: 2,
  exoActive: true, exoIS: 85, exoCot: 35, exoPeriodes: 3, exoDegressif: true, debutSuivi: '2026-S42', rappelEcheance: { actif: true, heuresAvant: 2 },
};

describe('règles fiscales', () => {
  it('accepte les règles de la sauvegarde', () => expect(validateParams(base)).toEqual([]));
  it('refuse des seuils non croissants', () => expect(validateBareme([{ taux: 0, jusqua: 100, libelle: '' }, { taux: 1, jusqua: 50, libelle: '' }, { taux: 2, jusqua: null, libelle: '' }])).toMatch(/croissants/));
  it('exige une dernière tranche illimitée', () => expect(validateBareme([{ taux: 0, jusqua: 100, libelle: '' }])).toMatch(/illimitée/));
  it('refuse un pourcentage hors bornes', () => expect(validateParams({ ...base, majoration: 150 })).toHaveLength(1));
  it('échéance : 2 jours → mardi 23 h 59', () => expect(deadlineLabel(2)).toBe('mardi 23 h 59 de la semaine suivante'));
  it('exonération dégressive identique au serveur (85 → 56,7 → 28,3)', () =>
    expect(exemptionSchedule(base).map((r) => r.is)).toEqual([85, 56.7, 28.3]));
  it('liste les paramètres modifiés', () => expect(diffParams(base, { ...base, majoration: 12 })).toEqual(['majoration']));
});
