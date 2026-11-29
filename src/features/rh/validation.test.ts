import { emptyAgent, validateAgent } from './validation';

const ok = { ...emptyAgent, last_name: 'Kader', first_name: 'Amine', discord_id: '1416313787165704222', birth_date: '1999-12-10',
  phone: '06 12 34 56 78', email: 'amine@exemple.fr', address: 'Paris' };

describe('validateAgent', () => {
  it('accepte une fiche complète', () => expect(validateAgent(ok)).toEqual({}));
  it('exige nom, prénom et identifiant Discord numérique', () => {
    const e = validateAgent({ ...emptyAgent, discord_id: 'amine#1234' });
    expect(Object.keys(e).sort()).toEqual(['discord_id', 'first_name', 'last_name']);
  });
  it('refuse une date de naissance future', () => expect(validateAgent({ ...ok, birth_date: '2999-01-01' }).birth_date).toBeDefined());
  it('refuse un e-mail ou un téléphone invalide', () => {
    expect(validateAgent({ ...ok, email: 'pas-un-mail' }).email).toBeDefined();
    expect(validateAgent({ ...ok, phone: 'abc' }).phone).toBeDefined();
  });
});
