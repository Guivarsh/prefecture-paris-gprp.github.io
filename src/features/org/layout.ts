// Mise en page de l'organigramme : services en arbre (haut → bas), flèches
// orthogonales du service parent vers ses sous-services. Quand un service n'a
// que des sous-services sans descendance et qu'ils sont nombreux, ils sont
// empilés en colonne (reliés par une ligne verticale) pour rester lisibles.

export interface OrgUnit { id: string; name: string; parent_id: string | null; color: string; sort_order: number }
export interface Box { id: string; x: number; y: number; w: number; h: number; depth: number }
export interface Edge { from: string; to: string; d: string }
export interface Layout { boxes: Map<string, Box>; edges: Edge[]; width: number; height: number }

export const SIZE = { unitW: 280, header: 48, row: 62, pad: 14, gapX: 44, gapY: 72, indent: 28, stackGap: 22, margin: 24 } as const;
export const STACK_FROM = 4;

export function unitHeight(members: number): number {
  return SIZE.header + Math.max(1, members) * SIZE.row + SIZE.pad;
}

export function layoutOrg(units: OrgUnit[], memberCount: (id: string) => number, extraH = 0): Layout {
  const ids = new Set(units.map((u) => u.id));
  const kids = new Map<string | null, OrgUnit[]>();
  for (const u of units) {
    const p = u.parent_id && ids.has(u.parent_id) ? u.parent_id : null;
    (kids.get(p) ?? kids.set(p, []).get(p)!).push(u);
  }
  for (const list of kids.values()) list.sort((a, b) => a.sort_order - b.sort_order || a.name.localeCompare(b.name, 'fr'));
  const children = (id: string | null) => kids.get(id) ?? [];
  const h = (id: string) => unitHeight(memberCount(id)) + extraH;
  const stacked = (id: string) => { const c = children(id); return c.length >= STACK_FROM && c.every((x) => children(x.id).length === 0); };

  // Largeur de chaque sous-arbre.
  const width = new Map<string, number>();
  const measure = (u: OrgUnit): number => {
    const c = children(u.id);
    let w: number = SIZE.unitW;
    if (c.length && stacked(u.id)) w = SIZE.unitW + SIZE.indent;
    else if (c.length) w = Math.max(SIZE.unitW, c.reduce((s, x) => s + measure(x), 0) + SIZE.gapX * (c.length - 1));
    width.set(u.id, w);
    return w;
  };
  const roots = children(null);
  roots.forEach(measure);

  // Hauteur de chaque niveau (la plus grande boîte, ou la colonne empilée).
  const levelH: number[] = [];
  const visit = (u: OrgUnit, depth: number) => {
    // Une colonne empilée n'occupe que la largeur de son service : elle ne
    // repousse pas les niveaux suivants des autres branches.
    levelH[depth] = Math.max(levelH[depth] ?? 0, h(u.id));
    if (!stacked(u.id)) children(u.id).forEach((c) => visit(c, depth + 1));
  };
  roots.forEach((r) => visit(r, 0));
  const levelY: number[] = [];
  levelH.forEach((_, d) => { levelY[d] = d === 0 ? SIZE.margin : levelY[d - 1]! + levelH[d - 1]! + SIZE.gapY; });

  const boxes = new Map<string, Box>();
  const edges: Edge[] = [];
  const place = (u: OrgUnit, left: number, depth: number) => {
    const w = width.get(u.id)!;
    const c = children(u.id);
    if (c.length && stacked(u.id)) {
      const x = left + (w - SIZE.unitW - SIZE.indent) / 2;
      const y = levelY[depth]!;
      boxes.set(u.id, { id: u.id, x, y, w: SIZE.unitW, h: h(u.id), depth });
      const lineX = x + SIZE.indent / 2;
      let cy = y + h(u.id) + SIZE.stackGap;
      for (const k of c) {
        boxes.set(k.id, { id: k.id, x: x + SIZE.indent, y: cy, w: SIZE.unitW, h: h(k.id), depth: depth + 1 });
        edges.push({ from: u.id, to: k.id, d: `M ${lineX} ${y + h(u.id)} V ${cy + 24} H ${x + SIZE.indent}` });
        cy += h(k.id) + SIZE.stackGap;
      }
      return;
    }
    const y = levelY[depth]!;
    if (!c.length) { boxes.set(u.id, { id: u.id, x: left + (w - SIZE.unitW) / 2, y, w: SIZE.unitW, h: h(u.id), depth }); return; }
    const total = c.reduce((s, k) => s + width.get(k.id)!, 0) + SIZE.gapX * (c.length - 1);
    let cl = left + (w - total) / 2;
    for (const k of c) { place(k, cl, depth + 1); cl += width.get(k.id)! + SIZE.gapX; }
    // Parent centré au-dessus de ses sous-services.
    const first = boxes.get(c[0]!.id)!, last = boxes.get(c[c.length - 1]!.id)!;
    const x = (first.x + last.x) / 2;
    boxes.set(u.id, { id: u.id, x, y, w: SIZE.unitW, h: h(u.id), depth });
    const midY = levelY[depth + 1]! - SIZE.gapY / 2;
    for (const k of c) {
      const b = boxes.get(k.id)!;
      edges.push({ from: u.id, to: k.id, d: `M ${x + SIZE.unitW / 2} ${y + h(u.id)} V ${midY} H ${b.x + SIZE.unitW / 2} V ${b.y}` });
    }
  };
  let left = SIZE.margin;
  for (const r of roots) { place(r, left, 0); left += width.get(r.id)! + SIZE.gapX * 2; }

  let maxX = 0, maxY = 0;
  for (const b of boxes.values()) { maxX = Math.max(maxX, b.x + b.w); maxY = Math.max(maxY, b.y + b.h); }
  return { boxes, edges, width: maxX + SIZE.margin, height: maxY + SIZE.margin };
}
