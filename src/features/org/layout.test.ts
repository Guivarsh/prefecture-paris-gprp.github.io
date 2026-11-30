import { describe, expect, it } from 'vitest';
import { layoutOrg, SIZE, unitHeight, type OrgUnit } from './layout';

const u = (id: string, parent: string | null, sort = 0): OrgUnit => ({ id, name: id, parent_id: parent, color: '#000000', sort_order: sort });
const overlap = (a: { x: number; y: number; w: number; h: number }, b: typeof a) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

describe('mise en page de l’organigramme', () => {
  it('arbre : enfants sous le parent, centrés, sans chevauchement, une flèche par lien', () => {
    const units = [u('p', null), u('a', 'p', 0), u('b', 'p', 1), u('a1', 'a'), u('a2', 'a', 1)];
    const L = layoutOrg(units, (id) => (id === 'p' ? 3 : 1));
    const p = L.boxes.get('p')!, a = L.boxes.get('a')!, b = L.boxes.get('b')!;
    expect(a.y).toBe(p.y + unitHeight(3) + SIZE.gapY);
    expect(a.x).toBeLessThan(b.x);
    expect(p.x).toBeCloseTo((a.x + b.x) / 2, 0);
    const all = [...L.boxes.values()];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i]!, all[j]!)).toBe(false);
    expect(L.edges).toHaveLength(4);
    expect(L.width).toBeGreaterThan(0);
  });
  it('beaucoup de services sans descendance : empilés en colonne', () => {
    const units = [u('p', null), ...['a', 'b', 'c', 'd', 'e'].map((x, i) => u(x, 'p', i))];
    const L = layoutOrg(units, () => 2);
    const xs = new Set(['a', 'b', 'c', 'd', 'e'].map((x) => L.boxes.get(x)!.x));
    expect(xs.size).toBe(1);
    expect(L.width).toBeLessThan(SIZE.unitW * 2);
    expect(L.edges).toHaveLength(5);
  });
  it('service dont le parent n’existe plus : affiché à la racine', () => {
    const L = layoutOrg([u('x', 'absent')], () => 0);
    expect(L.boxes.get('x')!.y).toBe(SIZE.margin);
  });
});

describe('colonne empilée à côté d’une branche', () => {
  it('ne repousse pas les sous-services voisins et ne chevauche rien', () => {
    const units = [u('p', null), u('sg', 'p', 0), u('rh', 'sg'), u('dsp', 'p', 1), ...['a', 'b', 'c', 'd', 'e'].map((x, i) => u(x, 'dsp', i))];
    const L = layoutOrg(units, () => 3);
    expect(L.boxes.get('rh')!.y).toBe(L.boxes.get('sg')!.y + unitHeight(3) + SIZE.gapY);
    const all = [...L.boxes.values()];
    for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) expect(overlap(all[i]!, all[j]!)).toBe(false);
  });
});
