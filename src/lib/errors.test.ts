import { toAppError } from './errors';

describe('toAppError', () => {
  it('traduit un refus PostgreSQL générique', () => expect(toAppError({ code: '42501', message: 'permission denied for table x' }).message).toBe('Accès refusé.'));
  it('conserve les messages métier du serveur', () => expect(toAppError({ code: '42501', message: 'Permission refusée : rh.read' }).message).toBe('Permission refusée : rh.read'));
  it('session expirée', () => expect(toAppError({ code: 'PGRST301', message: 'JWT expired' }).message).toMatch(/session a expiré/));
  it('perte de réseau', () => expect(toAppError(new TypeError('Failed to fetch')).code).toBe('network'));
});
