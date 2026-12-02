import {
  Compartment,
  EditorState,
  Text,
  type Transaction,
  type TransactionSpec,
} from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { Backend, FileData } from '../../shared/contracts/backend';
import { editorExtensions, settingsExtensions } from './extensions';
import { loadSettings, type EditorSettings } from '../settings/preferences';

export type SaveStatus = 'saved' | 'unsaved' | 'saving' | 'error';
export interface Document {
  preview?: boolean;
  preferences: Compartment;
  path: string;
  state: EditorState;
  version: string;
  revision: number;
  savedRevision: number;
  status: SaveStatus;
  error?: string;
  scrollTop: number;
  timer?: ReturnType<typeof setTimeout>;
  deadline?: ReturnType<typeof setTimeout>;
  saving?: Promise<void>;
}

const lineSeparator = new Compartment();
export interface DiskComparison {
  file: Document;
  path: string;
  revision: number;
  version: string;
  editorText: string;
  disk: FileData;
}

// React sees metadata transitions only. CodeMirror owns persistent text and history.
export class Documents {
  readonly files = new Map<string, Document>();
  private listeners = new Set<() => void>();
  private generation = 0;
  private held = false;
  private disposed = false;
  private opening = new Map<string, Promise<Document>>();
  private editRevision = 0;
  private previewSequence = 0;
  private settings = loadSettings();
  private editor?: {
    file: Document;
    dispatch: (spec: TransactionSpec) => void;
    focus?: () => void;
  };
  private pastes = new Map<Promise<void>, { file: Document; from: number; to: number }>();
  bindEditor(file: Document, dispatch: (spec: TransactionSpec) => void, focus?: () => void) {
    const editor = { file, dispatch, focus };
    this.editor = editor;
    return () => {
      if (this.editor === editor) this.editor = undefined;
    };
  }
  focus(file: Document) {
    if (this.editor?.file === file) this.editor.focus?.();
  }
  edit(file: Document, spec: TransactionSpec) {
    if (this.disposed) return;
    if (this.editor?.file === file) this.editor.dispatch(spec);
    else this.update(file, file.state.update(spec));
  }
  paste(file: Document, prepare: () => Promise<string>): Promise<void> {
    const { from, to } = file.state.selection.main;
    const bookmark = { file, from, to };
    const pending = Promise.resolve()
      .then(prepare)
      .then((text) => {
        if (this.disposed || this.files.get(file.path) !== file) return;
        this.edit(file, {
          changes: { from: bookmark.from, to: bookmark.to, insert: text },
          selection: { anchor: bookmark.from + text.length },
          userEvent: 'input.paste',
        });
      })
      .finally(() => this.pastes.delete(pending));
    this.pastes.set(pending, bookmark);
    return pending;
  }
  constructor(
    readonly projectId: string,
    private api: Pick<Backend, 'readFile' | 'saveFile'>,
  ) {}
  subscribe = (callback: () => void) => {
    this.listeners.add(callback);
    return () => {
      this.listeners.delete(callback);
    };
  };
  snapshot = () => this.generation;
  private emit() {
    this.generation++;
    this.listeners.forEach((listener) => listener());
  }
  private status(file: Document, status: SaveStatus) {
    if (file.status !== status) {
      file.status = status;
      this.emit();
    }
  }
  async open(path: string, preview = false): Promise<Document> {
    const existing = this.files.get(path);
    if (existing) {
      if (preview) this.previewSequence++;
      if (!preview) this.pin(existing);
      return existing;
    }
    const pending = this.opening.get(path);
    if (pending)
      return pending.then((file) => {
        if (!preview) this.pin(file);
        return file;
      });
    const previewRequest = preview ? ++this.previewSequence : 0;
    const load = this.api
      .readFile(this.projectId, path)
      .then((data) => {
        if (preview && previewRequest !== this.previewSequence)
          throw new Error('Preview superseded by a newer file selection.');
        if (preview)
          for (const file of [...this.files.values()]) {
            if (file.preview && file.revision === file.savedRevision && !file.saving)
              this.remove(file);
          }
        const file = this.add(path, data);
        file.preview = preview;
        return file;
      })
      .finally(() => this.opening.delete(path));
    this.opening.set(path, load);
    return load;
  }
  add(path: string, data: FileData): Document {
    const preferences = new Compartment();
    const file: Document = {
      path,
      preferences,
      state: EditorState.create({
        doc: data.text,
        extensions: [
          editorExtensions,
          preferences.of(settingsExtensions(this.settings)),
          lineSeparator.of(EditorState.lineSeparator.of(data.lineEnding)),
        ],
      }),
      version: data.version,
      revision: 0,
      savedRevision: 0,
      status: 'saved',
      scrollTop: 0,
    };
    this.files.set(path, file);
    this.emit();
    return file;
  }
  update(file: Document, transaction: Transaction) {
    for (const bookmark of this.pastes.values()) {
      if (bookmark.file !== file) continue;
      bookmark.from = transaction.changes.mapPos(bookmark.from, 1);
      bookmark.to = Math.max(bookmark.from, transaction.changes.mapPos(bookmark.to, -1));
    }
    file.state = transaction.state;
    if (!transaction.docChanged) return;
    file.preview = false;
    file.revision++;
    this.editRevision++;
    this.status(file, 'unsaved');
    this.schedule(file);
  }
  private schedule(file: Document) {
    if (this.held || this.disposed || !this.settings.autosave) return;
    clearTimeout(file.timer);
    const save = () => {
      void this.save(file).catch(() => {
        /* Error remains on the document. */
      });
    };
    file.timer = setTimeout(save, this.settings.autosaveDelay);
    file.deadline ??= setTimeout(save, 5000);
  }
  async save(file: Document): Promise<void> {
    clearTimeout(file.timer);
    clearTimeout(file.deadline);
    file.deadline = undefined;
    if (file.saving) {
      await file.saving;
      return this.save(file);
    }
    if (file.revision === file.savedRevision) return;
    await this.write(file, file.version);
  }
  private async write(file: Document, expectedVersion: string) {
    const revision = file.revision;
    // Exactly one whole-document serialization, when a save is actually due.
    const text = file.state.sliceDoc();
    this.status(file, 'saving');
    file.saving = this.api
      .saveFile(this.projectId, file.path, text, expectedVersion)
      .then((version) => {
        file.version = version;
        file.savedRevision = revision;
        file.error = undefined;
        this.status(file, file.revision === revision ? 'saved' : 'unsaved');
      })
      .catch((error) => {
        file.error = String(error);
        this.status(file, 'error');
        throw error;
      })
      .finally(() => {
        file.saving = undefined;
      });
    await file.saving;
    if (file.revision !== file.savedRevision) this.schedule(file);
  }
  private checkComparison({
    file,
    path,
    revision,
    version,
  }: Pick<DiskComparison, 'file' | 'path' | 'revision' | 'version'>) {
    if (
      this.disposed ||
      this.files.get(path) !== file ||
      file.revision !== revision ||
      file.version !== version ||
      file.saving
    ) {
      throw new Error('The editor changed during review. Refresh the comparison.');
    }
  }
  async compareDisk(file: Document): Promise<DiskComparison> {
    const snapshot = { file, path: file.path, revision: file.revision, version: file.version };
    const disk = await this.api.readFile(this.projectId, snapshot.path);
    this.checkComparison(snapshot);
    return { ...snapshot, editorText: file.state.sliceDoc(), disk };
  }
  async resolveDisk(comparison: DiskComparison, choice: 'editor' | 'disk') {
    this.checkComparison(comparison);
    const { file, disk, path } = comparison;
    if (choice === 'editor') {
      // Use the reviewed disk hash for this write only. Another external
      // change must fail the same native checks as an ordinary save.
      await this.write(file, disk.version);
      return;
    }
    const latest = await this.api.readFile(this.projectId, path);
    this.checkComparison(comparison);
    if (latest.version !== disk.version)
      throw new Error('The disk file changed again. Refresh the comparison.');
    this.edit(file, {
      changes: {
        from: 0,
        to: file.state.doc.length,
        insert: Text.of(disk.text.split(disk.lineEnding)),
      },
      effects: lineSeparator.reconfigure(EditorState.lineSeparator.of(disk.lineEnding)),
      annotations: isolateHistory.of('full'),
      userEvent: 'input.revert',
    });
    file.version = disk.version;
    file.savedRevision = file.revision;
    file.error = undefined;
    this.status(file, 'saved');
  }
  async saveAll() {
    await Promise.all(this.opening.values());
    const errors: string[] = [];
    // Compilation/project switching must include assets still being imported.
    while (this.pastes.size) {
      const results = await Promise.allSettled(this.pastes.keys());
      for (const result of results)
        if (result.status === 'rejected') errors.push(String(result.reason));
    }
    for (const file of this.files.values()) {
      try {
        await this.save(file);
      } catch (reason) {
        errors.push(`${file.path}: ${String(reason)}`);
      }
    }
    if (errors.length) throw new Error(errors.join('\n'));
    if (this.dirty) throw new Error('The document changed while saving. Please compile again.');
  }
  holdAutosave(held: boolean) {
    this.held = held;
    for (const file of this.files.values()) {
      clearTimeout(file.timer);
      clearTimeout(file.deadline);
      file.deadline = undefined;
      if (!held && file.revision !== file.savedRevision) this.schedule(file);
    }
  }
  configure(settings: EditorSettings) {
    this.settings = settings;
    for (const file of this.files.values()) {
      if (!settings.previewTabs) file.preview = false;
      clearTimeout(file.timer);
      clearTimeout(file.deadline);
      file.deadline = undefined;
      this.edit(file, { effects: file.preferences.reconfigure(settingsExtensions(settings)) });
      if (file.revision !== file.savedRevision) this.schedule(file);
    }
    this.emit();
  }
  get dirty() {
    return [...this.files.values()].some((file) => file.revision !== file.savedRevision);
  }
  revisions() {
    return String(this.editRevision);
  }
  pin(file: Document) {
    if (file.preview) {
      file.preview = false;
      this.emit();
    }
  }
  private remove(file: Document) {
    clearTimeout(file.timer);
    clearTimeout(file.deadline);
    this.files.delete(file.path);
    this.emit();
  }
  async close(path: string) {
    while (this.pastes.size) await Promise.all(this.pastes.keys());
    const file = this.files.get(path);
    if (!file) return;
    await this.save(file);
    if (file.revision !== file.savedRevision)
      throw new Error('The file changed while closing. Your edits are retained.');
    this.remove(file);
  }
  reorder(from: string, to: string) {
    const files = [...this.files.values()];
    const source = files.findIndex((file) => file.path === from),
      target = files.findIndex((file) => file.path === to);
    if (source < 0 || target < 0 || source === target) return;
    const [file] = files.splice(source, 1);
    files.splice(target, 0, file);
    this.files.clear();
    files.forEach((file) => this.files.set(file.path, file));
    this.emit();
  }
  relocate(from: string, to: string | null) {
    for (const [path, file] of [...this.files]) {
      if (path !== from && !path.startsWith(`${from}/`)) continue;
      clearTimeout(file.timer);
      clearTimeout(file.deadline);
      this.files.delete(path);
      if (to !== null) {
        file.path = to + path.slice(from.length);
        this.files.set(file.path, file);
      }
    }
    this.editRevision++;
    this.emit();
  }
  async reloadSaved(read: (paths: string[]) => Promise<Record<string, FileData | null>>) {
    await Promise.all(this.opening.values());
    if (this.dirty) throw new Error('Save pending edits before refreshing files from Git.');
    const data = await read([...this.files.keys()]);
    // Recheck after I/O: even a programmatic edit must not be overwritten.
    if (this.dirty)
      throw new Error('A buffer changed during refresh. Its edits have been retained.');
    for (const path of this.files.keys())
      if (!(path in data)) throw new Error(`Missing refresh result for ${path}`);
    for (const [path, file] of this.files) {
      const next = data[path];
      if (next === null) {
        this.files.delete(path);
        continue;
      }
      if (next.version === file.version) continue;
      const replacement = this.add(path, next);
      replacement.scrollTop = file.scrollTop;
      replacement.state = replacement.state.update({
        selection: {
          anchor: Math.min(file.state.selection.main.head, replacement.state.doc.length),
        },
      }).state;
    }
    this.editRevision++;
    this.emit();
  }
  dispose() {
    this.disposed = true;
    this.holdAutosave(true);
    this.listeners.clear();
  }
}
