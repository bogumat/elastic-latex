import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { usePdfDocument, type Artifact } from './usePdfDocument';
import { PageNavigation } from './PageNavigation';
import { usePdfDestination, type PdfDestination } from './usePdfDestination';
import './text-layer.css';
import type { OpenEditMenu } from '../llm/SelectionMenu';
import { PdfPage } from './PdfPage';
import { layoutPages, pageScrollTop, visiblePages, surfaceBounds } from './layout';
import { RenderQueue } from './render-queue';
import { measure } from '../../performance/probes';
import type { Backend } from '../../shared/contracts/backend';

export default memo(function Preview({
  api,
  artifact,
  active,
  destination,
  onSource,
  onEditMenu,
  defaultZoom = 0,
}: {
  api: Backend;
  artifact: Artifact;
  active: boolean;
  destination?: PdfDestination;
  onEditMenu?: OpenEditMenu;
  onSource: (path: string, line: number, selected: string | undefined, page: number) => void;
  defaultZoom?: number;
}) {
  const host = useRef<HTMLDivElement>(null);
  const { loaded, error: loadError } = usePdfDocument(api, artifact);
  const pdf = loaded?.pdf;
  const queue = useRef(new RenderQueue());
  const [range, setRange] = useState({ first: 0, last: 0 });
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(defaultZoom);
  useEffect(() => setZoom(defaultZoom), [defaultZoom]);
  const [width, setWidth] = useState(500);
  const [visible, setVisible] = useState(!document.hidden);
  const [paintedBuild, setPaintedBuild] = useState<string>();
  const [error, setError] = useState('');
  const lookupSequence = useRef(0);
  useEffect(
    () => () => {
      lookupSequence.current++;
    },
    [artifact.buildId],
  );
  const loadedId = loaded?.buildId;
  const ready = useCallback(() => setPaintedBuild(loadedId), [loadedId]);
  useEffect(() => setError(''), [artifact]);
  const locate = useCallback(
    async (page: number, x: number, y: number, selected?: string) => {
      if (loadedId !== artifact.buildId) return;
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
    [api, artifact.projectId, artifact.buildId, loadedId, onSource],
  );
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const observer = new ResizeObserver(([entry]) => {
      clearTimeout(timer);
      if (entry.contentRect.width > 0)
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
    if (!active || !layouts.length) return;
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
  const bounds = useMemo(() => surfaceBounds(layouts), [layouts]);
  const marker = usePdfDestination(
    api,
    artifact,
    destination,
    active && loadedId === artifact.buildId ? pdf : undefined,
    layouts,
    host,
    setError,
  );
  const focused = useRef<PdfDestination>(undefined);
  useLayoutEffect(() => {
    if (marker && 'page' in marker.request && focused.current !== marker.request) {
      const element = host.current?.querySelector<HTMLElement>(`[data-page="${marker.page}"]`);
      if (element) {
        element.focus({ preventScroll: true });
        focused.current = marker.request;
      }
    }
  }, [range, marker]);
  const firstRendered = Math.max(0, range.first - 1);
  const lastRendered = Math.min(layouts.length - 1, range.last + 1);
  const renderCount = Math.max(1, lastRendered - firstRendered + 1);
  function goToPage(next: number) {
    host.current!.scrollTop = pageScrollTop(layouts, next);
  }
  return (
    <section className="preview" aria-label="PDF preview">
      <div className="pane-toolbar">
        <PageNavigation page={page} total={pdf?.numPages ?? 0} goToPage={goToPage} />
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
        <div className="pdf-pages" style={bounds}>
          {pdf &&
            visible &&
            active &&
            layouts.slice(firstRendered, lastRendered + 1).map((layout, offset) => {
              const index = firstRendered + offset;
              return (
                <PdfPage
                  key={`${pdf.loadingTask.docId}:${index}`}
                  pdf={pdf}
                  page={index + 1}
                  layout={layout}
                  queue={queue.current}
                  marker={marker?.page === index + 1 ? marker.point : undefined}
                  pixelBudget={Math.floor((8 * 1024 * 1024) / (renderCount * 2))}
                  onReady={ready}
                  onError={setError}
                  onLocate={locate}
                  onEditMenu={loaded?.buildId === artifact.buildId ? onEditMenu : undefined}
                />
              );
            })}
        </div>
      </div>
      {paintedBuild !== artifact.buildId && !loadError && !error && (
        <div className="preview-notice" role="status">
          Updating PDF…
        </div>
      )}
      {(loadError || error) && (
        <div className="preview-notice error" role="alert">
          {loadError || error}
        </div>
      )}
    </section>
  );
});
