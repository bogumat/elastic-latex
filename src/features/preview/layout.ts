export interface PageSize {
  width: number;
  height: number;
}

export interface PageLayout extends PageSize {
  scale: number;
  top: number;
}

// The scroll surface and its pages share this gutter in both zoom modes.
const PAGE_GAP = 24;
const MIN_SCALE = 0.2;

export function layoutPages(sizes: readonly PageSize[], width: number, zoom: number): PageLayout[] {
  let top = PAGE_GAP;
  return sizes.map((size) => {
    const scale = zoom || Math.max(MIN_SCALE, (width - PAGE_GAP * 2) / size.width);
    const layout = { scale, width: size.width * scale, height: size.height * scale, top };
    top += layout.height + PAGE_GAP;
    return layout;
  });
}

export function pageScrollTop(layouts: readonly PageLayout[], page: number) {
  return Math.max(0, (layouts[page - 1]?.top ?? PAGE_GAP) - PAGE_GAP);
}

export function surfaceBounds(layouts: readonly PageLayout[]) {
  const last = layouts.at(-1);
  return {
    height: last ? last.top + last.height + PAGE_GAP : 0,
    minWidth: layouts.reduce((width, page) => Math.max(width, page.width + PAGE_GAP * 2), 0),
  };
}

export function visiblePages(layouts: readonly PageLayout[], top: number, height: number) {
  if (!layouts.length) return { first: 0, last: 0, page: 1 };
  // Locate the first intersecting page without walking every preceding page.
  let low = 0;
  let high = layouts.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const layout = layouts[middle];
    if (layout.top + layout.height <= top) low = middle + 1;
    else high = middle;
  }
  const first = Math.min(low, layouts.length - 1);
  const bottom = top + height;
  let last = first;
  while (last + 1 < layouts.length && layouts[last + 1].top < bottom) last++;
  let current = first;
  let mostVisible = -1;
  for (let index = first; index <= last; index++) {
    const layout = layouts[index];
    const overlap = Math.min(bottom, layout.top + layout.height) - Math.max(top, layout.top);
    if (overlap > mostVisible) {
      mostVisible = overlap;
      current = index;
    }
  }
  return { first, last, page: current + 1 };
}
