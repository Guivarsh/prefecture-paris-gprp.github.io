import { describe, expect, it } from 'vitest';
import { FileText } from 'lucide-react';
import { fold, matchPages, type SearchPage } from './GlobalSearch';

const P: SearchPage[] = [
  { to: '/rh/agents', label: 'Personnel', group: 'Ressources humaines', icon: FileText },
  { to: '/fiscalite/declarations', label: 'Déclarations', group: 'Finances publiques', icon: FileText },
  { to: '/securite/registre', label: 'Registre des visiteurs', group: 'Sécurité', icon: FileText },
];
describe('recherche globale', () => {
  it('ignore accents et majuscules', () => { expect(fold('Éléphant Œuvre')).toBe('elephant ouvre'); });
  it('trouve les pages par libellé ou groupe, tous les mots requis', () => {
    expect(matchPages(P, 'declar').map((p) => p.to)).toEqual(['/fiscalite/declarations']);
    expect(matchPages(P, 'securite visiteurs').map((p) => p.to)).toEqual(['/securite/registre']);
    expect(matchPages(P, 'ressources').map((p) => p.to)).toEqual(['/rh/agents']);
    expect(matchPages(P, '  ')).toEqual([]);
    expect(matchPages(P, 'registre paie')).toEqual([]);
  });
});
