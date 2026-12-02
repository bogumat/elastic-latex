import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useMemo,
  useState,
  useSyncExternalStore,
} from 'react';
import { save } from '@tauri-apps/plugin-dialog';
import { desktop, type Backend, type Project, type Toolchain } from '../shared/contracts/backend';
import type { Document, Documents } from '../features/editor/documents';
import { Editor } from '../features/editor/Editor';
import { EditorTabs } from '../features/editor/EditorTabs';
import { FileTree } from '../features/projects/FileTree';
import { Sidebar } from '../features/projects/Sidebar';
import { Breadcrumbs } from '../features/projects/Breadcrumbs';
import type { SourceLocation } from '../features/editor/outline';
import { darkTheme, type EditorSettings } from '../features/settings/preferences';
import { ProjectOperations, type WorkspaceControl } from './project-operations';
import { useProjectActions } from './useProjectActions';
import { useBuild } from './useBuild';
import type { PdfDestination } from '../features/preview/usePdfDestination';
import { BuildPanel } from '../features/build/BuildPanel';
import { SaveIndicator } from '../features/editor/SaveIndicator';
import { Divider } from '../shared/Divider';
import { pasteImage } from '../features/editor/paste/images';
import { SelectionMenu, type EditMenu } from '../features/llm/SelectionMenu';
import {
  fitsModelPassage,
  matchPdfText,
  sourceTarget,
  type EditTarget,
} from '../features/llm/selection';

const InlineEdit = lazy(() => import('../features/llm/InlineEdit'));
const PassageReview = lazy(() => import('../features/llm/PassageReview'));
const DiskReview = lazy(() => import('../features/editor/DiskReview'));
const Preview = lazy(() => import('../features/preview/Preview'));
const ProjectSearch = lazy(() => import('../features/projects/ProjectSearch'));
const QuickOpen = lazy(() => import('../features/projects/QuickOpen'));
const GitPanel = lazy(() => import('../features/git/GitPanel'));

interface InlineOptions {
  returnToPage?: number;
  instruction?: string;
  compose?: boolean;
}

interface WorkspaceProps {
  api: Backend;
  project: Project;
  documents: Documents;
  initialRoot: string;
  toolchain?: Toolchain;
  onOpen: () => Promise<void>;
  onClone: () => Promise<void>;
  onCloseFolder: () => Promise<void>;
  onError: (message: string) => void;
  settings: EditorSettings;
  onSettings: (category: 'All' | 'LLM Editing') => void;
  control: React.RefObject<WorkspaceControl | null>;
}
export default function Workspace({
  api,
  project,
  documents,
  initialRoot,
  toolchain,
  onOpen,
  onClone,
  onCloseFolder,
  onError,
  control,
  settings,
  onSettings,
}: WorkspaceProps) {
  useSyncExternalStore(documents.subscribe, documents.snapshot);
  const [active, setActive] = useState<string>();
  const [root, setRoot] = useState(initialRoot);
  const [line, setLine] = useState<number>();
  const [navigation, setNavigation] = useState(0);
  const [location, setLocation] = useState<SourceLocation>({ line: 1 });
  const updateLocation = useCallback(
    (next: SourceLocation) =>
      setLocation((previous) =>
        previous.line === next.line &&
        previous.section?.title === next.section?.title &&
        previous.section?.line === next.section?.line
          ? previous
          : next,
      ),
    [],
  );
  const effectiveTheme = darkTheme(settings);
  useEffect(() => documents.configure(settings), [documents, settings, effectiveTheme]);
  const [searchOpen, setSearchOpen] = useState(false);
  const [reviewFile, setReviewFile] = useState<Document>();
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [quickOpen, setQuickOpen] = useState(false);
  const [gitOpen, setGitOpen] = useState(false);
  const [treeVersion, setTreeVersion] = useState(0);
  const [editMenu, setEditMenu] = useState<EditMenu>();
  const [pdfDestination, setPdfDestination] = useState<PdfDestination>();
  const [editTarget, setEditTarget] = useState<EditTarget & InlineOptions & { id: number }>();
  const [passage, setPassage] = useState<EditTarget & { id: number }>();
  const openReview = useCallback(
    (target: EditTarget) => {
      if (!fitsModelPassage(target.source)) {
        onError('Select a smaller passage to review (up to 128 KiB).');
        return;
      }
      setEditTarget(undefined);
      setPassage((previous) => ({ ...target, id: (previous?.id ?? 0) + 1 }));
    },
    [onError],
  );
  const openEdit = useCallback((target: EditTarget, options: InlineOptions = {}) => {
    if (!options.instruction) setPassage(undefined);
    setEditTarget((previous) => ({
      ...target,
      ...options,
      id: (previous?.id ?? 0) + 1,
    }));
  }, []);
  const closeMenu = useCallback(() => setEditMenu(undefined), []);
  const openSequence = useRef(0);
  const operations = useMemo(() => new ProjectOperations(documents), [documents]);
  const { active: operation, reloadRequired: reloadFailed } = useSyncExternalStore(
    operations.subscribe,
    operations.snapshot,
  );
  const building = operation?.kind === 'build';
  const gitBusy = operation?.kind === 'git' ? operation.action : null;
  const leaving = operation?.kind === 'leave';
  const fileBusy = leaving || operation?.kind === 'files' || operation?.kind === 'reload';
  const { result, artifact, builtRevision, log, panel, setPanel, compile, invalidate } = useBuild({
    api,
    documents,
    projectId: project.id,
    root,
    toolchain,
    operations,
    onError,
  });
  const relocate = useCallback((path: string, target: string | null) => {
    const remap = (value: string) =>
      value === path || value.startsWith(`${path}/`)
        ? target === null
          ? ''
          : target + value.slice(path.length)
        : value;
    setRoot(remap);
    setActive((value) => (value ? remap(value) || undefined : undefined));
    setNavigation((value) => value + 1);
  }, []);
  const reloaded = useCallback(() => {
    setRoot((previous) => (documents.files.has(previous) ? previous : ''));
    setTreeVersion((value) => value + 1);
  }, [documents]);
  const { runFileBatch, replaceProject, refreshBuffers, runGit } = useProjectActions({
    api,
    documents,
    projectId: project.id,
    operations,
    onRelocate: relocate,
    onReload: reloaded,
    onInvalidate: invalidate,
  });
  const [mode, setMode] = useState<'split' | 'source' | 'pdf'>(settings.defaultView);
  const canRequestEdit =
    desktop && settings.llm.enabled && gitBusy !== 'pull' && !fileBusy && !reloadFailed;
  useEffect(() => {
    if (!canRequestEdit) {
      setEditMenu(undefined);
      setEditTarget(undefined);
    }
  }, [canRequestEdit]);
  useEffect(() => {
    setEditMenu(undefined);
  }, [artifact, mode, active]);
  const files = [...documents.files.values()];
  const importImage = useCallback(
    async (image: Blob) => {
      const snippet = await pasteImage(api, documents, root, image);
      setTreeVersion((value) => value + 1);
      return snippet;
    },
    [api, documents, root],
  );
  const file = files.find((file) => file.path === active) ?? files[0];
  useEffect(() => {
    if (!canRequestEdit || mode === 'pdf' || passage?.file !== file) setPassage(undefined);
  }, [canRequestEdit, mode, passage, file]);
  const saveAll = useCallback(async () => {
    const { active, reloadRequired } = operations.snapshot();
    if (reloadRequired)
      throw new Error('Reload files before saving. Your edits remain in the editor.');
    if (active) throw new Error('Wait for the active operation. Your edits remain in the editor.');
    await documents.saveAll();
  }, [documents, operations]);
  useEffect(() => {
    control.current = {
      save: saveAll,
      busy: () => !!operations.snapshot().active,
      leave: (action) =>
        operations.run({ kind: 'leave' }, async () => {
          await documents.saveAll();
          await action();
        }),
    };
    return () => {
      control.current = null;
    };
  }, [control, saveAll, operations, documents]);
  const openFile = useCallback(
    (path: string, targetLine?: number, preview = false) => {
      const request = ++openSequence.current;
      return documents
        .open(path, preview)
        .then((opened) => {
          if (request !== openSequence.current) return;
          setActive(path);
          setLine(targetLine);
          setNavigation((value) => value + 1);
          return opened;
        })
        .catch((reason) => {
          if (request === openSequence.current) onError(String(reason));
        });
    },
    [documents, onError],
  );
  useEffect(() => {
    const keys = (event: KeyboardEvent) => {
      if (operations.snapshot().active?.kind === 'leave' || (!event.metaKey && !event.ctrlKey))
        return;
      if (event.key.toLowerCase() === 'b') {
        event.preventDefault();
        setSidebarHidden((value) => !value);
        return;
      }
      if (event.key.toLowerCase() === 'f' && event.shiftKey) {
        event.preventDefault();
        setSearchOpen(true);
        return;
      }
      if (event.key.toLowerCase() === 'p') {
        event.preventDefault();
        setQuickOpen(true);
        return;
      }
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!event.repeat) void compile();
      }
      if (event.key === 'Enter') {
        event.preventDefault();
        void compile();
      }
    };
    window.addEventListener('keydown', keys);
    return () => window.removeEventListener('keydown', keys);
  }, [compile, operations]);
  const openSource = useCallback(
    async (path: string, targetLine: number, selected: string | undefined, page: number) => {
      setPdfDestination(undefined);
      setMode((previous) => (previous === 'pdf' ? 'split' : previous));
      const opened = await openFile(path, targetLine);
      if (!opened) return;
      if (builtRevision !== `${root}:${documents.revisions()}`)
        return onError(
          'Source changed since this PDF was built. Select the passage in the source editor or compile again.',
        );
      if (selected) {
        const target = matchPdfText(opened, targetLine, selected);
        if (target) openEdit(target, { returnToPage: mode === 'pdf' ? page : undefined });
        else
          onError('Select the exact LaTeX passage in the source editor, then press ⌘K to edit it.');
      }
    },
    [builtRevision, root, documents, onError, openFile, openEdit, mode],
  );
  const currentPdf = !!artifact && builtRevision === `${root}:${documents.revisions()}`;
  const freshness = !artifact
    ? 'No preview yet'
    : result?.status !== 'succeeded'
      ? 'Earlier successful build'
      : !currentPdf
        ? 'PDF out of date'
        : 'Last build succeeded';
  async function exportPdf() {
    if (!artifact) return;
    try {
      const destination = await save({
        defaultPath: `${root
          .replace(/\.tex$/, '')
          .split('/')
          .pop()}.pdf`,
        filters: [{ name: 'PDF', extensions: ['pdf'] }],
      });
      if (destination) await api.exportPdf(project.id, artifact.buildId, destination);
    } catch (reason) {
      onError(String(reason));
    }
  }
  return (
    <>
      <header className="app-header">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true">
            ε
          </span>
          <strong>Elastic</strong>
          <span className="header-divider" />
          <span title={project.path}>{project.name}</span>
        </div>
        <div className="header-actions">
          <button
            onClick={() => void onOpen()}
            disabled={!desktop || building || !!gitBusy || fileBusy}
          >
            Open Folder…
          </button>
          <button
            onClick={() => void onClone()}
            disabled={!desktop || building || !!gitBusy || fileBusy}
          >
            Clone…
          </button>
          <button
            onClick={() => setGitOpen((value) => !value)}
            aria-pressed={gitOpen}
            disabled={!desktop || !!gitBusy || fileBusy}
          >
            Git
          </button>
          <button aria-label="Settings" title="Settings (⌘,)" onClick={() => onSettings('All')}>
            ⚙
          </button>
          <button
            className="close-folder"
            onClick={() => void onCloseFolder()}
            disabled={!desktop || building || !!gitBusy || fileBusy}
            title="Close working folder"
            aria-label="Close working folder"
          >
            ×
          </button>
          <label className="root-picker">
            Root{' '}
            <select
              aria-label="Root document"
              value={root}
              disabled={building || !!gitBusy || fileBusy}
              onChange={(event) => setRoot(event.target.value)}
            >
              <option value="" disabled>
                Select a root
              </option>
              {[...new Set([root, ...files.map((file) => file.path)])]
                .filter(Boolean)
                .filter((path) => path.endsWith('.tex'))
                .map((path) => (
                  <option key={path} value={path}>
                    {path}
                  </option>
                ))}
            </select>
          </label>
          <button
            className="primary compile"
            disabled={
              !!gitBusy ||
              fileBusy ||
              reloadFailed ||
              (!building && (!toolchain?.available || !root))
            }
            title={toolchain?.message}
            onClick={() =>
              building
                ? void api.cancel().catch((reason) => onError(String(reason)))
                : void compile()
            }
          >
            {building ? '■ Stop build' : '▷ Compile'}
          </button>
          <button disabled={!artifact} onClick={() => void exportPdf()}>
            Export PDF
          </button>
        </div>
      </header>
      {!desktop && <div className="demo-banner">{toolchain?.message}</div>}
      {desktop && toolchain && !toolchain.available && (
        <div className="demo-banner">{toolchain.message}</div>
      )}
      {reloadFailed && (
        <div className="demo-banner error" role="alert">
          Files could not be refreshed after Git changed the folder. Editing and builds are paused
          to protect your buffers.{' '}
          <button onClick={() => void refreshBuffers().catch((reason) => onError(String(reason)))}>
            Retry reload
          </button>
        </div>
      )}
      <div className="workspace">
        <Sidebar hidden={sidebarHidden}>
          {!gitOpen && (
            <FileTree
              key={`${project.id}:${treeVersion}`}
              api={api}
              projectId={project.id}
              projectPath={project.path}
              active={file?.path}
              onOpen={(path, pin) => openFile(path, undefined, settings.previewTabs && !pin)}
              revealActive={settings.revealActive}
              onError={onError}
              onBatch={runFileBatch}
              disabled={building || !!gitBusy || fileBusy || reloadFailed}
            />
          )}
          {gitOpen && (
            <Suspense fallback={<aside className="git-panel">Loading source control…</aside>}>
              <GitPanel
                projectId={project.id}
                busy={gitBusy}
                blocked={building || fileBusy || reloadFailed}
                onAction={runGit}
                onClose={() => setGitOpen(false)}
              />
            </Suspense>
          )}
        </Sidebar>
        <div className="workspace-main">
          <div className="workspace-toolbar">
            <button
              aria-label="Toggle sidebar"
              aria-pressed={!sidebarHidden}
              title="Toggle sidebar (⌘B)"
              onClick={() => setSidebarHidden((value) => !value)}
            >
              ☰
            </button>
            <Breadcrumbs
              api={api}
              project={project}
              path={file?.path}
              location={location}
              onOpen={openFile}
            />
            <button onClick={() => setSearchOpen(true)} title="Search project (⌘⇧F)">
              Search
            </button>
            <button onClick={() => setQuickOpen(true)} title="Quick Open (⌘P)">
              Quick Open
            </button>
            {mode !== 'pdf' && artifact && file?.path.endsWith('.tex') && (
              <button
                disabled={!currentPdf || !!operation || reloadFailed}
                title={
                  currentPdf
                    ? 'Locate the current source line in the PDF'
                    : 'Compile the current source to locate this line'
                }
                onClick={() => {
                  const line = file.state.doc.lineAt(file.state.selection.main.head).number;
                  setPdfDestination({ buildId: artifact.buildId, path: file.path, line });
                  if (mode === 'source') setMode('split');
                }}
              >
                Show in PDF
              </button>
            )}
            {canRequestEdit && file && mode !== 'pdf' && (
              <>
                <button
                  title="Generate LaTeX at the cursor or from the selected text"
                  onClick={() => {
                    const target = sourceTarget(file, 'write');
                    if (target) openEdit(target, { compose: true });
                    else onError('Use a single selection or cursor to write LaTeX.');
                  }}
                >
                  Write LaTeX
                </button>
                <button
                  title="Review the source selection or current line (⌥⌘K)"
                  onClick={() => {
                    const target = sourceTarget(file);
                    if (target) openReview(target);
                    else onError('Select a passage or place the cursor on a nonempty source line.');
                  }}
                >
                  Review passage
                </button>
              </>
            )}
            <div className="view-switch" aria-label="Workspace view">
              {(['source', 'split', 'pdf'] as const).map((view) => (
                <button
                  key={view}
                  aria-pressed={mode === view}
                  onClick={() => {
                    setPdfDestination(undefined);
                    setMode(view);
                  }}
                >
                  {view === 'pdf' ? 'PDF' : view[0].toUpperCase() + view.slice(1)}
                </button>
              ))}
            </div>
          </div>
          <div className={`panes mode-${mode}`}>
            <section className="source-pane" aria-label="Source">
              <EditorTabs
                documents={documents}
                active={file}
                disabled={building || !!gitBusy || fileBusy || reloadFailed}
                onSelect={(path) => {
                  setActive(path || undefined);
                  setLine(undefined);
                  setNavigation((value) => value + 1);
                }}
                onError={onError}
              />
              {file ? (
                <Editor
                  documents={documents}
                  file={file}
                  line={line}
                  navigation={navigation}
                  readOnly={gitBusy === 'pull' || fileBusy || reloadFailed}
                  onEditMenu={canRequestEdit ? setEditMenu : undefined}
                  onEdit={openEdit}
                  onReview={openReview}
                  onPasteImage={importImage}
                  onError={onError}
                  onLocation={updateLocation}
                />
              ) : (
                <div className="empty-state">
                  <h2>Your project is open.</h2>
                  <p>Select a source file to begin.</p>
                </div>
              )}
              {canRequestEdit && passage && passage.file === file && mode !== 'pdf' && (
                <Suspense fallback={null}>
                  <PassageReview
                    key={JSON.stringify([
                      passage.id,
                      settings.llm.provider,
                      settings.llm.profiles[settings.llm.provider],
                    ])}
                    documents={documents}
                    root={root}
                    target={passage}
                    settings={settings.llm}
                    onSettings={() => onSettings('LLM Editing')}
                    onRevise={(quote, instruction) => openEdit(quote, { instruction })}
                    onClose={() => {
                      setPassage(undefined);
                      setLine(undefined);
                      setNavigation((value) => value + 1);
                    }}
                  />
                </Suspense>
              )}
            </section>
            <Divider />
            <div className="preview-pane">
              {artifact ? (
                <Suspense fallback={<div className="empty-state">Loading PDF tools…</div>}>
                  <Preview
                    api={api}
                    artifact={artifact}
                    active={mode !== 'source'}
                    destination={
                      pdfDestination &&
                      ('page' in pdfDestination ||
                        (currentPdf && pdfDestination.path === file?.path))
                        ? pdfDestination
                        : undefined
                    }
                    defaultZoom={settings.pdfZoom}
                    onEditMenu={canRequestEdit ? setEditMenu : undefined}
                    onSource={openSource}
                  />
                </Suspense>
              ) : (
                <>
                  <div className="pane-toolbar">
                    <span>PDF PREVIEW</span>
                    <span className="muted">{building ? 'Compiling…' : 'Waiting for a build'}</span>
                  </div>
                  <div className="empty-state">
                    <div className="paper-outline">
                      <span />
                      <span />
                      <span />
                      <span />
                    </div>
                    <h2>Your words, on paper.</h2>
                    <p>
                      {building
                        ? 'TeX is preparing your document. Keep writing.'
                        : 'Compile your root document to see it here.'}
                    </p>
                    <span className="key-hint">⌘ ↵</span>
                  </div>
                </>
              )}
            </div>
          </div>
          <BuildPanel
            result={result}
            building={building}
            log={log}
            panel={panel}
            onPanel={setPanel}
            onOpen={openFile}
          />
        </div>
      </div>
      {canRequestEdit && editMenu && (
        <SelectionMenu menu={editMenu} close={closeMenu} onError={onError} />
      )}
      <Suspense fallback={null}>
        {reviewFile && documents.files.get(reviewFile.path) === reviewFile && (
          <DiskReview
            documents={documents}
            file={reviewFile}
            onClose={() => setReviewFile(undefined)}
            onResolve={async (comparison, choice) => {
              await operations.run({ kind: 'files' }, () =>
                documents.resolveDisk(comparison, choice),
              );
              onError('');
            }}
          />
        )}
        {canRequestEdit &&
          editTarget &&
          documents.files.get(editTarget.path) === editTarget.file && (
            <InlineEdit
              key={editTarget.id}
              documents={documents}
              root={root}
              target={editTarget}
              initialInstruction={editTarget.instruction}
              initialCompose={editTarget.compose}
              onSettings={() => onSettings('LLM Editing')}
              onError={onError}
              settings={settings.llm}
              onClose={() => {
                setEditTarget(undefined);
                if (editTarget.returnToPage && artifact && mode === 'split') {
                  setPdfDestination({ buildId: artifact.buildId, page: editTarget.returnToPage });
                  setMode('pdf');
                  return;
                }
                setLine(undefined);
                setNavigation((value) => value + 1);
              }}
            />
          )}
        {searchOpen && (
          <ProjectSearch
            api={api}
            documents={documents}
            blocked={building || !!gitBusy || fileBusy || reloadFailed}
            onOpen={openFile}
            onReplace={replaceProject}
            onClose={() => setSearchOpen(false)}
          />
        )}
        {quickOpen && (
          <QuickOpen
            api={api}
            projectId={project.id}
            onOpen={openFile}
            onClose={() => setQuickOpen(false)}
          />
        )}
      </Suspense>
      <footer className="status-bar">
        <SaveIndicator file={file} building={building || !!gitBusy} />
        {file?.status === 'error' && (
          <button disabled={!!operation || reloadFailed} onClick={() => setReviewFile(file)}>
            Compare with disk
          </button>
        )}
        <span>{freshness}</span>
        <span className="muted">
          {desktop ? 'Local · pdfLaTeX' : 'Browser sample'}
          <span className="status-divider">|</span>UTF-8
        </span>
      </footer>
    </>
  );
}
