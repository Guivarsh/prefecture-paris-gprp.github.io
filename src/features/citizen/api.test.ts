import { describe, expect, it } from 'vitest';
import { arreteState, requestWhen } from './api';

describe('espace citoyen', () => {
  const base = { effective_from: null as string | null, effective_until: null as string | null, status: 'publie' as const };
  it('état d’un arrêté selon ses dates', () => {
    expect(arreteState(base, '2026-12-03')).toBe('en_vigueur');
    expect(arreteState({ ...base, effective_from: '2026-12-10' }, '2026-12-03')).toBe('a_venir');
    expect(arreteState({ ...base, effective_until: '2026-12-02' }, '2026-12-03')).toBe('expire');
    expect(arreteState({ ...base, effective_from: '2026-12-03', effective_until: '2026-12-03' }, '2026-12-03')).toBe('en_vigueur');
    expect(arreteState({ ...base, status: 'abroge' as never }, '2026-12-03')).toBe('abroge');
    expect(arreteState({ ...base, status: 'brouillon' as never }, '2026-12-03')).toBe('brouillon');
  });
  it('horaire retenu pour une demande', () => {
    const r = { requested_start: 'A', proposed_start: 'B', scheduled_start: 'C' };
    expect(requestWhen({ ...r, status: 'en_attente' })).toBe('A');
    expect(requestWhen({ ...r, status: 'contre_proposition' })).toBe('B');
    expect(requestWhen({ ...r, status: 'accepte' })).toBe('C');
    expect(requestWhen({ ...r, status: 'refuse' })).toBe('A');
  });
});
