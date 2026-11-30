// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { DEFAULT_TEMPLATES, docSvg, docVars, esc, euro, fillTags, FONT_FILES, SAMPLE_DOCS, TEMPLATE_FIELDS, TEMPLATE_TAGS, weekLabel, wrapText } from './budgetDocs';

const lines = [{ designation: 'Radios', quantite: 15, prixUnitaire: 3000 }, { designation: 'Menottes <b>', quantite: 8, prixUnitaire: 3500 }];
const req = { ref: 'DM-NMZ62C', service: 'Police nationale', requester: 'Ilan Tyrel', object: 'Radios et 1 autre article', nature: 'equipement', urgency: 'urgente' as const,
  justification: 'Équipement & police judiciaire', lines, amount: 73000, period: '2026-11', receivedAt: '2026-11-21T20:00:00Z', status: 'partielle', amountGranted: 59000,
  decisionLines: lines.map((l, i) => ({ ...l, quantiteDemandee: l.quantite, prixDemande: l.prixUnitaire, quantite: i ? 4 : l.quantite, motif: i ? 'Stock' : null })),
  comment: null, decidedAt: '2026-11-22T10:00:00Z', decidedBy: 'Pierre LALLEMENT', envelope: 'Moyens' };
const pay = { ref: 'PY-2026S45', period: '2026-S45', service: 'Préfecture', agentsCount: 1, total: 81498, primes: 5000, envelopeBefore: 50000, envelopeAfter: -31498,
  paidAt: '2026-11-09T18:00:00Z', paidBy: 'X', lines: [{ nom: 'Jean BALARIN', detail: 'Préfet de région', heures: 20, taux: 5000, prime: 5000, verse: 81498 }] };

describe('bulletins du budget', () => {
  it('contenu : montants, tampons, échappement', () => {
    const d = docSvg('demande', req);
    expect(d).toContain('DEMANDE DE MOYENS'); expect(d).toContain('REÇUE'); expect(d).toContain('73 000 €'); expect(d).toContain('Menottes &lt;b&gt;');
    expect(d).toContain('Urgente');
    const dec = docSvg('decision', req);
    expect(dec).toContain('DÉCISION BUDGÉTAIRE'); expect(dec).toContain('PARTIEL'); expect(dec).toContain('59 000 €'); expect(dec).toContain('↳ Stock');
    const p = docSvg('etat_paye', pay);
    expect(p).toContain('VERSÉE'); expect(p).toContain('Semaine 45 · 02/11/2026 – 08/11/2026'); expect(p).toContain('insuffisante');
  });
  it('rendu PNG avec les polices du site', async () => {
    await initWasm(readFileSync('node_modules/@resvg/resvg-wasm/index_bg.wasm'));
    const fontBuffers = FONT_FILES.map((f) => new Uint8Array(readFileSync(`public/fonts/${f}`)));
    for (const kind of ['demande', 'decision', 'etat_paye'] as const) {
      const png = new Resvg(docSvg(kind, kind === 'etat_paye' ? pay : req), { font: { fontBuffers, defaultFontFamily: 'Inter', loadSystemFonts: false } }).render().asPng();
      expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
      expect(png.length).toBeGreaterThan(20000);
    }
  });
  it('modèle personnalisé avec balises', () => {
    const dec = docSvg('decision', { ...req, status: 'accordee' }, { titre: 'ARRÊTÉ {ref}', pied: 'Crédits de {accorde} pour {service} ({mois}) — {inconnue} {constructor}', tampon: 'VALIDÉ' });
    expect(dec).toContain('ARRÊTÉ DM-'); expect(dec).toContain('VALIDÉ'); expect(dec).toContain('{inconnue} {constructor}');
    expect(dec).toContain('novembre 2026'); expect(dec).not.toContain('DÉCISION BUDGÉTAIRE');
    expect(docSvg('decision', { ...req, status: 'accordee' })).toContain('Les crédits sont imputés sur l’enveloppe');
    expect(docSvg('demande', req, { titre: '  ' })).toContain('DEMANDE DE MOYENS');
    expect(docSvg('demande', { sample: true })).toContain('Police nationale');
    expect(docSvg('etat_paye', pay, { pied: 'Versé par {verse_par} <b>' })).toContain('Versé par X &lt;b&gt;');
    expect(fillTags('Enveloppe {service} · {mois}', { service: 'Police', mois: '' })).toBe('Enveloppe Police');
    for (const k of ['demande', 'decision', 'etat_paye'] as const) {
      const tags = TEMPLATE_TAGS[k].map((t) => t.tag);
      const vars = docVars(k, k === 'etat_paye' ? SAMPLE_DOCS.etat_paye : SAMPLE_DOCS[k]);
      expect(tags.every((t) => t in vars)).toBe(true);
      for (const f of TEMPLATE_FIELDS[k]) for (const m of DEFAULT_TEMPLATES[k][f.key].matchAll(/\{([a-z_]+)\}/g)) expect(tags).toContain(m[1]);
    }
  });
  it('utilitaires', () => {
    expect(euro(1234567)).toBe('1 234 567 €');
    expect(esc('<a & "b">')).toBe('&lt;a &amp; &quot;b&quot;&gt;');
    expect(weekLabel('2026-S48')).toBe('Semaine 48 · 23/11/2026 – 29/11/2026');
    expect(wrapText('un deux trois quatre cinq', 10, 60).length).toBeGreaterThan(1);
  });
});
