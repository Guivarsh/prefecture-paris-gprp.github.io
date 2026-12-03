import { describe, expect, it } from 'vitest';
import { actionLabel, ago } from './ActivityPage';
import { pageLabel } from '@/lib/pageLabel';

describe('activité des comptes', () => {
  it('libellé des pages', () => {
    expect(pageLabel('/paie')).toBe('Paie › Heures et paie');
    expect(pageLabel('/entreprise/8d1c0c3e-0000-4000-8000-000000000000')).toBe('Entreprises › Fiche entreprise');
    expect(pageLabel('/')).toBe('Général › Tableau de bord');
    expect(pageLabel('/admin/activite/')).toBe('Administration › Activité des comptes');
  });
  it('durées relatives et actions lisibles', () => {
    const now = Date.parse('2026-12-03T15:00:00Z');
    expect(ago('2026-12-03T14:59:40Z', now)).toBe('à l’instant');
    expect(ago('2026-12-03T14:55:00Z', now)).toBe('il y a 5 min');
    expect(ago('2026-12-03T12:00:00Z', now)).toBe('il y a 3 h');
    expect(ago(null, now)).toBe('—');
    expect(actionLabel('declaration_submit', 'tax_declarations')).toBe('Dépôt · déclaration');
    expect(actionLabel('employee_create', 'company_employees')).toBe('Création · salarié d’entreprise');
  });
});
