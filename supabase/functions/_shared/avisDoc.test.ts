// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync, writeFileSync } from 'node:fs';
import { initWasm, Resvg } from '@resvg/resvg-wasm';
import { FONT_FILES } from './budgetDocs';
import { avisPath, avisSvg, SAMPLE_AVIS } from './avisDoc';

const heightOf = (svg: string) => Number(/height="(\d+(?:\.\d+)?)"/.exec(svg)![1]);

describe('avis d’imposition', () => {
  it('contenu, tampon selon le statut', () => {
    const s = avisSvg(SAMPLE_AVIS);
    expect(s).toContain('AVIS D’IMPOSITION'); expect(s).toContain('À PAYER'); expect(s).toContain('22 099 €'); expect(s).toContain('Taxi G7');
    expect(s).toContain('Cotisations · John Garcia (salaire 60 908 €)'); expect(s).toContain('Impôt · de 20 000 € à 100 000 € à 17 %');
    expect(s).toContain('Impôt sur le bénéfice (14,26 % effectif)'); expect(s).toContain('avant le 26/11/2026');
    const paid = avisSvg({ ...SAMPLE_AVIS, status: 'payee', paid_at: '2026-11-25T10:00:00Z' });
    expect(paid).toContain('PAYÉ'); expect(paid).not.toContain('À PAYER'); expect(paid).toContain('Réglé le 25/11/2026');
    expect(avisPath('c1', 'BI-1', 'payee')).toBe('c1/avis/BI-1-payee.png');
  });
  it('la hauteur suit le nombre de salariés ; noms échappés', () => {
    const d = SAMPLE_AVIS.snapshot.declaration!;
    const many = { ...SAMPLE_AVIS, snapshot: { ...SAMPLE_AVIS.snapshot, declaration: { ...d, detail: { ...d.detail, salaries: Array.from({ length: 30 }, (_, i) => ({ nom: `Salarié <${i}>`, salaire: 1000, cotisation: 0 })) } } } };
    const s = avisSvg(many);
    expect(heightOf(s)).toBeGreaterThan(heightOf(avisSvg(SAMPLE_AVIS)) + 23 * 52 - 1);
    expect(s).toContain('Salarié &lt;29&gt;');
    const masse = { ...SAMPLE_AVIS, snapshot: { ...SAMPLE_AVIS.snapshot, declaration: { ...d, detail: { ...d.detail, cotBase: 'masse', cot: [{ de: 0, a: null, taux: 5, montant: 6959 }] } } } };
    expect(avisSvg(masse)).toContain('Cotisations · à 5 %');
  });
  it('rendu PNG', async () => {
    await initWasm(readFileSync('node_modules/@resvg/resvg-wasm/index_bg.wasm'));
    const fontBuffers = FONT_FILES.map((f) => new Uint8Array(readFileSync(`public/fonts/${f}`)));
    const png = new Resvg(avisSvg(SAMPLE_AVIS), { font: { fontBuffers, defaultFontFamily: 'Inter', loadSystemFonts: false }, fitTo: { mode: 'zoom', value: 1.4 } }).render().asPng();
    expect([...png.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
    if (process.env.AVIS_OUT) writeFileSync(process.env.AVIS_OUT, png);
  });
});
