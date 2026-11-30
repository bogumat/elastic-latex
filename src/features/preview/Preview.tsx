import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentProxy } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import './text-layer.css';
import type { OpenEditMenu } from '../llm/SelectionMenu';
import { PdfPage } from './PdfPage';
import { layoutPages, pageScrollTop, visiblePages, type PageSize } from './layout';
import { RenderQueue } from './render-queue';
import { measure } from '../../performance/probes';
import type { Backend } from '../../shared/contracts/backend';

GlobalWorkerOptions.workerSrc = workerUrl;
export interface Artifact {
  projectId: string;
  buildId: string;
}

// Page geometry stays mounted; canvases and text layers are limited to the viewport.
export default memo(function Preview({
  api,
  artifact,
  active,
  onSource,
  onEditMenu,
  defaultZoom = 0,
}: {
  api: Backend;
  artifact: Artifact;
  active: boolean;
  onEditMenu?: OpenEditMenu;
  onSource: (path: string, line: number, selected: string | undefined, page: number) => void;
  defaultZoom?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [loaded, setDocument] = useState<{
    pdf: PDFDocumentProxy;
    sizes: PageSize[];
    buildId: string;
  }>();
  const pdf = loaded?.pdf;
  const queue = useRef(new RenderQueue());
  const [range, setRange] = useState({ first: 0, last: 0 });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(defaultZoom);
  useEffect(() => setZoom(defaultZoom), [defaultZoom]);
  const [width, setWidth] = useState(500);
  const [visible, setVisible] = useState(!document.hidden);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const lookupSequence = useRef(0);
  useEffect(
    () => () => {
      lookupSequence.current++;
    },
    [artifact.buildId],
  );
  const ready = useCallback(() => setLoading(false), []);
  const locate = useCallback(
    async (page: number, x: number, y: number, selected?: string) => {
      const sequence = ++lookupSequence.current;
      setError('');
      try {
        const location = await api.sourceLocation(artifact.projectId, artifact.buildId, page, x, y);
        if (sequence === lookupSequence.current)
          onSource(location.path, location.line, selected, page);
      } catch (reason) {
        if (sequence === lookupSequence.current) setError(String(reason));
      }
    },
    [api, artifact.projectId, artifact.buildId, onSource],
  );
  useEffect(() => {
    let obsolete = false;
    let task: ReturnType<typeof getDocument> | undefined;
    setLoading(true);
    setError('');
    void api
      .readArtifact(artifact.projectId, artifact.buildId)
      .then((bytes) => {
        if (obsolete) return;
        const base = new URL('./pdf/', document.baseURI).href;
        task = getDocument({
          data: new Uint8Array(bytes),
          cMapUrl: `${base}cmaps/`,
          cMapPacked: true,
          standardFontDataUrl: `${base}standard_fonts/`,
          wasmUrl: `${base}wasm/`,
        });
        return task.promise.then(async (next) => {
          const sizes: PageSize[] = [];
          // Read dimensions only, with bounded concurrency; never paint offscreen pages.
          for (let first = 1; first <= next.numPages; first += 8) {
            if (obsolete) return;
            sizes.push(
              ...(await Promise.all(
                Array.from(
                  { length: Math.min(8, next.numPages - first + 1) },
                  async (_, offset) => {
                    const source = await next.getPage(first + offset);
                    const viewport = source.getViewport({ scale: 1 });
                    return { width: viewport.width, height: viewport.height };
                  },
                ),
              )),
            );
          }
          if (!obsolete) {
            setPage((p) => Math.min(p, next.numPages));
            setDocument({ pdf: next, sizes, buildId: artifact.buildId });
          }
        });
      })
      .catch((reason) => {
        if (!obsolete) {
          setError(String(reason));
          setLoading(false);
        }
      });
    return () => {
      obsolete = true;
      void task?.destroy();
    };
  }, [api, artifact.projectId, artifact.buildId]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(([entry]) => {
      clearTimeout(timer);
      timer = setTimeout(() => setWidth(entry.contentRect.width), 150);
    });
    observer.observe(host.current!);
    const visibility = () => setVisible(!document.hidden);
    document.addEventListener('visibilitychange', visibility);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, []);
  const layouts = useMemo(
    () => measure('pdf-layout', () => layoutPages(loaded?.sizes ?? [], width, zoom)),
    [loaded, width, zoom],
  );
  useEffect(() => {
    const viewport = host.current!;
    let frame = 0;
    const update = () => {
      const {
        first,
        last,
        page: current,
      } = visiblePages(layouts, viewport.scrollTop, viewport.clientHeight);
      setPage(current);
      setRange((previous) =>
        previous.first === first && previous.last === last ? previous : { first, last },
      );
    };
    const scroll = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(update);
    };
    const observer = new ResizeObserver(scroll);
    observer.observe(viewport);
    viewport.addEventListener('scroll', scroll, { passive: true });
    // Preserve the current page on zoom, resize and successful PDF replacement.
    const index = Math.min(page - 1, Math.max(0, layouts.length - 1));
    viewport.scrollTop = pageScrollTop(layouts, index + 1);
    update();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      viewport.removeEventListener('scroll', scroll);
    };
    // Page/range changes from scrolling must not reset scroll position.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [layouts, active]);
  const firstRendered = Math.max(0, range.first - 1);
  const lastRendered = Math.min(layouts.length - 1, range.last + 1);
  const renderCount = Math.max(1, lastRendered - firstRendered + 1);
  function goToPage(next: number) {
    host.current!.scrollTop = pageScrollTop(layouts, next);
  }
  return (
    <section className="preview" aria-label="PDF preview">
      <div className="pane-toolbar">
        <div className="toolbar-group">
          <button
            disabled={!pdf || page <= 1}
            onClick={() => goToPage(page - 1)}
            aria-label="Previous page"
          >
            ‹
          </button>
          <span>
            {page} / {pdf?.numPages ?? '—'}
          </span>
          <button
            disabled={!pdf || page >= pdf.numPages}
            onClick={() => goToPage(page + 1)}
            aria-label="Next page"
          >
            ›
          </button>
        </div>
        <div className="toolbar-group">
          <button
            onClick={() => setZoom((z) => Math.max(0.25, (z || 1) - 0.25))}
            aria-label="Zoom out"
          >
            −
          </button>
          <button onClick={() => setZoom(0)}>
            {zoom ? `${Math.round(zoom * 100)}%` : 'Fit width'}
          </button>
          <button onClick={() => setZoom((z) => Math.min(3, (z || 1) + 0.25))} aria-label="Zoom in">
            +
          </button>
        </div>
      </div>
      <div className="pdf-viewport" ref={host}>
        <div className="pdf-pages">
          {pdf &&
            layouts.map((layout, index) => (
              <PdfPage
                key={`${pdf.loadingTask.docId}:${index}`}
                pdf={pdf}
                page={index + 1}
                layout={layout}
                queue={queue.current}
                enabled={visible && active && index >= firstRendered && index <= lastRendered}
                pixelBudget={Math.floor((8 * 1024 * 1024) / (renderCount * 2))}
                onReady={ready}
                onError={setError}
                onLocate={locate}
                onEditMenu={loaded?.buildId === artifact.buildId ? onEditMenu : undefined}
              />
            ))}
        </div>
      </div>
      {loading && (
        <div className="preview-notice" role="status">
          Updating PDF…
        </div>
      )}
      {error && (
        <div className="preview-notice error" role="alert">
          {error}
        </div>
      )}
    </section>
  );
});
