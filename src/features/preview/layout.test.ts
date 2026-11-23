import { describe, expect, it } from 'vitest';
import { layoutPages, pageScrollTop, visiblePages } from './layout';

describe('PDF page geometry', () => {
  it('fits mixed page sizes and keeps gaps independent of zoom', () => {
    const sizes = [
      { width: 600, height: 800 },
      { width: 800, height: 600 },
    ];
    const fitted = layoutPages(sizes, 648, 0);
    expect(fitted).toEqual([
      { top: 24, width: 600, height: 800, scale: 1 },
      { top: 848, width: 600, height: 450, scale: 0.75 },
    ]);
    const zoomed = layoutPages(sizes, 648, 2);
    expect(zoomed[1]).toEqual({ top: 1648, width: 1600, height: 1200, scale: 2 });
    expect(pageScrollTop(zoomed, 2)).toBe(1624);
    expect(pageScrollTop([], 1)).toBe(0);
  });

  it('handles empty documents, page gaps, exact boundaries, and the end of a PDF', () => {
    const pages = layoutPages(
      Array.from({ length: 3 }, () => ({ width: 100, height: 100 })),
      148,
      1,
    );
    expect(visiblePages([], 0, 100)).toEqual({ first: 0, last: 0, page: 1 });
    expect(visiblePages(pages, 0, 148)).toEqual({ first: 0, last: 0, page: 1 });
    expect(visiblePages(pages, 124, 100)).toEqual({ first: 1, last: 1, page: 2 });
    expect(visiblePages(pages, 100, 200)).toEqual({ first: 0, last: 2, page: 2 });
    expect(visiblePages(pages, 1000, 100)).toEqual({ first: 2, last: 2, page: 3 });
  });

  it('finds the same visible pages as intersection checks across a long, mixed-size PDF', () => {
    const pages = layoutPages(
      Array.from({ length: 2000 }, (_, index) => ({
        width: 600,
        height: 500 + (index % 7) * 50,
      })),
      648,
      1,
    );
    for (let top = 0; top < pages.at(-1)!.top; top += 7913) {
      const visible = pages
        .map((page, index) => ({ page, index }))
        .filter(({ page }) => page.top + page.height > top && page.top < top + 900);
      const mostVisible = visible.reduce((best, entry) => {
        const overlap = (p: typeof entry.page) =>
          Math.min(top + 900, p.top + p.height) - Math.max(top, p.top);
        return overlap(entry.page) > overlap(best.page) ? entry : best;
      });
      expect(visiblePages(pages, top, 900)).toEqual({
        first: visible[0].index,
        last: visible.at(-1)!.index,
        page: mostVisible.index + 1,
      });
    }
  });
});
