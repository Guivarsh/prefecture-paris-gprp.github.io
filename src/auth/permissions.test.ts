import { satisfies } from './permissions';

describe('satisfies', () => {
  const granted = new Set(['rh.read', 'finance.read']);
  it('sans exigence : autorisé', () => expect(satisfies(granted, undefined)).toBe(true));
  it('any : une permission suffit', () => expect(satisfies(granted, { any: ['admin.users', 'rh.read'] })).toBe(true));
  it('any : aucune → refus', () => expect(satisfies(granted, { any: ['admin.users'] })).toBe(false));
  it('all : toutes requises', () => {
    expect(satisfies(granted, { all: ['rh.read', 'finance.read'] })).toBe(true);
    expect(satisfies(granted, { all: ['rh.read', 'paie.read'] })).toBe(false);
  });
});
