import { memo, useEffect, useRef } from 'react';
import { TextLayer, type PDFDocumentProxy } from 'pdfjs-dist';

import { isEditShortcut } from '../llm/selection';
import type { OpenEditMenu } from '../llm/SelectionMenu';
import type { PageLayout } from './layout';
import type { RenderQueue } from './render-queue';

function release(element: HTMLElement) {
  element.querySelectorAll('canvas').forEach((canvas) => {
    canvas.width = canvas.height = 0;
  });
  element.replaceChildren();
}

export const PdfPage = memo(function PdfPage({
  pdf,
  page,
  layout,
  marker,
  pixelBudget,
  queue,
  onReady,
  onError,
  onLocate,
  onEditMenu,
}: {
  pdf: PDFDocumentProxy;
  page: number;
  layout: PageLayout;
  marker?: { x: number; y: number };
  pixelBudget: number;
  queue: RenderQueue;
  onReady: () => void;
  onError: (message: string) => void;
  onEditMenu?: OpenEditMenu;
  onLocate: (page: number, x: number, y: number, selected?: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const layerHost = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };
  const { width, height, scale } = layout;
  useEffect(() => {
    const element = layerHost.current!;
    let obsolete = false;
    let render: ReturnType<Awaited<ReturnType<PDFDocumentProxy['getPage']>>['render']> | undefined;
    let text: TextLayer | undefined;
    let canvas: HTMLCanvasElement | undefined;
    void queue
      .run(async () => {
        if (obsolete) return;
        const source = await pdf.getPage(page);
        if (obsolete) return;
        const viewport = source.getViewport({ scale });
        const ratio = Math.min(
          window.devicePixelRatio || 1,
          Math.sqrt(pixelBudget / (width * height)),
        );
        const content = document.createElement('div');
        content.style.setProperty('--scale-factor', `${scale}`);
        content.style.setProperty('--total-scale-factor', `${scale * source.userUnit}`);
        canvas = document.createElement('canvas');
        canvas.width = Math.floor(width * ratio);
        canvas.height = Math.floor(height * ratio);
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        content.append(canvas);
        try {
          render = source.render({ canvas, viewport, transform: [ratio, 0, 0, ratio, 0, 0] });
          await render.promise;
          if (obsolete) return;
          const layer = document.createElement('div');
          layer.className = 'textLayer';
          content.append(layer);
          text = new TextLayer({
            textContentSource: source.streamTextContent(),
            container: layer,
            viewport,
          });
          await text.render();
          if (obsolete) return;
          release(element);
          element.replaceChildren(content);
          canvas = undefined;
          callbacks.current.onReady();
          performance.mark('elastic:pdf-visible');
        } finally {
          if (canvas) canvas.width = canvas.height = 0;
          source.cleanup();
        }
      })
      .catch((reason) => {
        if (!obsolete) callbacks.current.onError(String(reason));
      });
    return () => {
      obsolete = true;
      render?.cancel();
      text?.cancel();
    };
  }, [pdf, page, scale, width, height, pixelBudget, queue]);
  useEffect(() => {
    const element = layerHost.current!;
    return () => release(element);
  }, []);
  function locate(x: number, y: number, selected?: string) {
    if (!host.current) return;
    void pdf
      .getPage(page)
      .then((source) => {
        const viewport = source.getViewport({ scale: 1 });
        const [pdfX, pdfY] = viewport.convertToPdfPoint(x, y);
        onLocate(
          page,
          (pdfX - source.view[0]) * source.userUnit,
          (source.view[3] - pdfY) * source.userUnit,
          selected,
        );
      })
      .catch((reason) => callbacks.current.onError(String(reason)));
  }
  return (
    <div
      className="pdf-page"
      role="region"
      aria-label={`Page ${page}`}
      data-page={page}
      title="Double-click to show source"
      onDoubleClick={(event) => {
        const bounds = event.currentTarget.getBoundingClientRect();
        locate((event.clientX - bounds.left) / scale, (event.clientY - bounds.top) / scale);
      }}
      tabIndex={onEditMenu ? 0 : -1}
      onKeyDown={(event) => {
        if (!onEditMenu || !isEditShortcut(event)) return;
        const selection = window.getSelection();
        if (!selection?.rangeCount || selection.isCollapsed) return;
        const range = selection.getRangeAt(0);
        const page = event.currentTarget;
        if (!page.closest('.pdf-pages')?.contains(range.commonAncestorContainer)) return;
        const bounds = page.getBoundingClientRect();
        const rect = Array.from(range.getClientRects()).find(
          (rect) =>
            rect.width && rect.height && rect.top >= bounds.top && rect.bottom <= bounds.bottom,
        );
        if (!rect) return;
        event.preventDefault();
        if (!event.repeat)
          locate(
            (rect.left + rect.width / 2 - bounds.left) / scale,
            (rect.top + rect.height / 2 - bounds.top) / scale,
            selection.toString(),
          );
      }}
      onContextMenu={(event) => {
        const selection = window.getSelection();
        if (!onEditMenu || !selection?.rangeCount || selection.isCollapsed) return;
        const range = selection.getRangeAt(0);
        const pages = event.currentTarget.closest('.pdf-pages');
        if (!pages?.contains(range.commonAncestorContainer)) return;
        const rect = Array.from(range.getClientRects()).find(
          (rect) =>
            rect.width &&
            rect.height &&
            event.clientX >= rect.left &&
            event.clientX <= rect.right &&
            event.clientY >= rect.top &&
            event.clientY <= rect.bottom,
        );
        const selected = selection.toString();
        if (!rect || !selected.trim()) return;
        const bounds = event.currentTarget.getBoundingClientRect();
        const x = (event.clientX - bounds.left) / scale;
        const y = (event.clientY - bounds.top) / scale;
        event.preventDefault();
        onEditMenu({
          x: event.clientX,
          y: event.clientY,
          text: selected,
          edit: () => locate(x, y, selected),
        });
      }}
      style={{ width, height, top: layout.top }}
      ref={host}
    >
      <div ref={layerHost} />
      {marker && (
        <span
          className="pdf-source-marker"
          aria-label="Source position"
          role="img"
          style={{ left: marker.x * width, top: marker.y * height }}
        />
      )}
    </div>
  );
});
