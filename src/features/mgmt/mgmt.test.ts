import { describe, expect, it } from 'vitest';
import { toCsv } from './FinanceExtraPages';
import { average, trainingState } from './HrDevPages';

describe('export CSV', () => {
  it('produit un fichier lisible par Excel (BOM, « ; », guillemets)', () => {
    const csv = toCsv([{ Nom: 'Dupont', Note: 'a;b', Actif: true, Montant: 12 }, { Nom: 'Le "Grand"', Autre: null }]);
    expect(csv.startsWith('﻿')).toBe(true);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Nom;Note;Actif;Montant;Autre');
    expect(lines[1]).toBe('Dupont;"a;b";oui;12;');
    expect(lines[2]).toBe('"Le ""Grand""";;;;');
  });
  it('gère un export vide', () => { expect(toCsv([])).toBe('﻿'); });
});

describe('formations et entretiens', () => {
  const base = { id: '1', agent_id: 'a', training_id: 't', obtained_on: '2026-01-01', trainer_name: null, note: null, revoked_at: null, revoked_reason: null };
  it('calcule l’état d’une habilitation', () => {
    expect(trainingState({ ...base, expires_on: null }).l).toBe('Valide');
    expect(trainingState({ ...base, expires_on: '2000-01-01' }).t).toBe('danger');
    const soon = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 10);
    expect(trainingState({ ...base, expires_on: soon }).t).toBe('warning');
    expect(trainingState({ ...base, expires_on: null, revoked_at: '2026-02-01' }).l).toBe('Retirée');
  });
  it('fait la moyenne des notes', () => {
    expect(average({ a: 4, b: 5 })).toBe(4.5);
    expect(average({})).toBeNull();
  });
});
