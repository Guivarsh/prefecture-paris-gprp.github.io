import { describe, expect, it, vi } from 'vitest';
vi.mock('@/lib/supabase', () => ({ supabase: { storage: { from: () => ({ getPublicUrl: (p: string) => ({ data: { publicUrl: `https://x/${p}` } }) }) } } }));
const { defaultEmail, displayName, withDefaults } = await import('./render');

describe('signatures', () => {
  it('nom et adresse', () => {
    expect(displayName('mathys', 'MARQUINA')).toBe('Mathys Marquina');
    expect(displayName('jean-luc', 'D’ARTAGNAN')).toBe('Jean-Luc D’Artagnan');
    expect(defaultEmail('Mathys', 'Marquina', 'gouvgprp.fr')).toBe('mathys.marquina@gouvgprp.fr');
    expect(defaultEmail('Élodie', 'Le Gall', 'gouvgprp.fr')).toBe('elodie.le-gall@gouvgprp.fr');
    expect(defaultEmail('A', 'B', '')).toBe('');
  });
  it('réglages par défaut complétés', () => {
    const s = withDefaults({ titre: 'Autre' });
    expect(s.titre).toBe('Autre');
    expect(s.lignes).toHaveLength(2);
    expect(s.afficherDiscord).toBe(true);
  });
});
