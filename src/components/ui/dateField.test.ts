import { describe, expect, it } from 'vitest';
import { frDate, frDateTime } from '@shared/dates.ts';
import { frToIso, isoToFr, maskDate } from './Field';
import { formatDate } from '@/lib/format';

describe('dates jj/mm/aaaa', () => {
  it('affichage', () => {
    expect(frDate('2026-11-30')).toBe('30/11/2026');
    expect(frDate('2026-11-30T23:30:00Z')).toBe('01/12/2026'); // heure de Paris
    expect(frDateTime('2026-11-30T13:05:00Z')).toBe('30/11/2026 à 14:05');
    expect(formatDate('2026-01-05')).toBe('05/01/2026');
  });
  it('saisie', () => {
    expect(maskDate('30112026')).toBe('30/11/2026');
    expect(maskDate('3011')).toBe('30/11');
    expect(maskDate('2026-11-30')).toBe('30/11/2026');
    expect(frToIso('30/11/2026')).toBe('2026-11-30');
    expect(frToIso('31/02/2026')).toBeNull();
    expect(frToIso('30/11')).toBeNull();
    expect(isoToFr('2026-12-01')).toBe('01/12/2026');
  });
});
