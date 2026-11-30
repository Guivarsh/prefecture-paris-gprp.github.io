import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/ui/OfficeViewer', () => ({ fixAnchoredImages: () => undefined }));
const { pageCuts } = await import('./docxToPdf');

describe('découpe des pages A4', () => {
  it('une page par cadre pleine page', () => {
    expect(pageCuts(4490, 794, [0, 1123, 2246, 3369])).toEqual([0, 1123, 2246, 3369]);
    expect(pageCuts(4490, 794, [12, 1123])).toEqual([0, 1123]);
  });
  it('sans cadre : hauteur A4', () => {
    const cuts = pageCuts(2500, 794, []);
    expect(cuts).toHaveLength(3);
    expect(Math.round(cuts[1]!)).toBe(1123);
  });
});
