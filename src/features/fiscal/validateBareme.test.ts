import { validateBareme } from './TaxRulesPage';

describe('validateBareme', () => {
  it('accepte le barème IS de la sauvegarde', () => {
    expect(validateBareme([
      { taux: 0, jusqua: 20000, libelle: '' }, { taux: 17, jusqua: 100000, libelle: '' }, { taux: 25, jusqua: 300000, libelle: '' },
      { taux: 35, jusqua: 600000, libelle: '' }, { taux: 43, jusqua: 1000000, libelle: '' }, { taux: 45, jusqua: null, libelle: '' },
    ])).toBeNull();
  });
  it('refuse des seuils non croissants', () => expect(validateBareme([{ taux: 0, jusqua: 100, libelle: '' }, { taux: 1, jusqua: 50, libelle: '' }, { taux: 2, jusqua: null, libelle: '' }])).toMatch(/croissants/));
  it('exige une dernière tranche illimitée', () => expect(validateBareme([{ taux: 0, jusqua: 100, libelle: '' }])).toMatch(/illimitée/));
  it('refuse un taux hors bornes', () => expect(validateBareme([{ taux: 120, jusqua: null, libelle: '' }])).toMatch(/taux/));
});
