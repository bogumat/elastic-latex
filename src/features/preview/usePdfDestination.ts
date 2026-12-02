import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { Backend } from '../../shared/contracts/backend';
import type { Artifact } from './usePdfDocument';
import { pageScrollTop, type PageLayout } from './layout';

export type PdfDestination = { buildId: string } & (
  { page: number } | { path: string; line: number }
);

interface ResolvedDestination {
  request: PdfDestination;
  page: number;
  // Fractions of the rotated page viewport stay valid across zoom changes.
  point?: { x: number; y: number };
}

export function usePdfDestination(
  api: Backend,
  artifact: Artifact,
  request: PdfDestination | undefined,
  pdf: PDFDocumentProxy | undefined,
  layouts: readonly PageLayout[],
  viewport: RefObject<HTMLDivElement | null>,
  onError: (message: string) => void,
) {
  const [resolved, setResolved] = useState<ResolvedDestination>();
  const applied = useRef<ResolvedDestination>(undefined);
  useEffect(() => {
    if (!pdf || !request || request.buildId !== artifact.buildId) return;
    let current = true;
    async function resolve(pdf: PDFDocumentProxy, request: PdfDestination) {
      if ('page' in request) return { request, page: request.page };
      const hit = await api.pdfLocation(
        artifact.projectId,
        artifact.buildId,
        request.path,
        request.line,
      );
      if (!current) return;
      const page = await pdf.getPage(hit.page);
      const view = page.getViewport({ scale: 1 });
      const [x, y] = view.convertToViewportPoint(
        page.view[0] + hit.x / page.userUnit,
        page.view[3] - hit.y / page.userUnit,
      );
      return { request, page: hit.page, point: { x: x / view.width, y: y / view.height } };
    }
    void resolve(pdf, request)
      .then((target) => {
        if (current) setResolved(target);
      })
      .catch((reason) => {
        if (current) onError(String(reason));
      });
    return () => {
      current = false;
    };
  }, [api, artifact, pdf, request, onError]);

  const target =
    pdf && resolved?.request === request && request?.buildId === artifact.buildId
      ? resolved
      : undefined;
  useLayoutEffect(() => {
    const host = viewport.current;
    if (!target || !host || applied.current === target) return;
    const layout = layouts[target.page - 1];
    if (!layout) return;
    applied.current = target;
    if (target.point) {
      host.scrollTop = layout.top + target.point.y * layout.height - host.clientHeight / 2;
      host.scrollLeft =
        (host.scrollWidth - layout.width) / 2 +
        target.point.x * layout.width -
        host.clientWidth / 2;
    } else {
      host.scrollTop = pageScrollTop(layouts, target.page);
    }
  }, [target, layouts, viewport]);
  return target;
}
