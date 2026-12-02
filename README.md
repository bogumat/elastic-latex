# Elastic

A local LaTeX editor for macOS. The architecture proposal includes a [review of the implementation and remaining priorities](ARCHITECTURE.md#implementation-review--2-december-2026).

## Run

Prerequisites: Node.js 22.12+ (tested with 25.2.1), a current stable Rust toolchain, Xcode Command Line Tools, and a local TeX installation with `latexmk` and `pdflatex`. MacTeX's `/Library/TeX/texbin` is discovered even when the app is launched from Finder.

```sh
npm ci
npm run tauri -- dev
```

Open `tests/fixtures/article` in the app for a small multi-file example. Select a root document, edit, and press **⌘ S** or **⌘ Enter** to save all open documents and compile. Compilation waits for pending image pastes and successful saves. If TeX is unavailable or no root is selected, ⌘ S still saves and explains what is needed to compile. Ordinary edits autosave after 750 ms, with a five-second maximum interval during continuous typing. Saves are deferred while a build is reading the project; the status bar makes this explicit.

Pressing **⌘ S** during a build or Git operation queues another save-all and compile after it finishes. All edited files are attempted even if one save fails; the failed files retain their edits and report their paths, and compilation stops until saving succeeds. Files are written to their original locations in the working folder; Git commits and pushes remain separate actions.

```sh
npm run build:app
open ~/Applications/Elastic.app
```

`npm run build:app` builds the macOS release and updates `~/Applications/Elastic.app`, then registers it with macOS for launchers such as Raycast. Restart Elastic after updating if it is running. A failed build or copy leaves the installed app intact. `npm run install:app` installs an already-built bundle without rebuilding; `npm run build` builds frontend assets only, including when invoked by Tauri's build hook.

The app icon is an editable vector in `src/assets/icon.svg`. `npm run icons` regenerates the PNG and macOS icon bundle from it; `npm run build:app` does this automatically.

The local `.app` is unsigned and not notarized for distribution. `npm run dev` alone opens a clearly labelled browser sample with in-memory files; filesystem access and compilation require the desktop app.

The development session that created this prototype used an isolated temporary Rust installation. If it still exists, the equivalent command is:

```sh
PATH=/private/tmp/elastic-cargo/bin:$PATH \
RUSTUP_HOME=/private/tmp/elastic-rustup \
CARGO_HOME=/private/tmp/elastic-cargo \
npm run tauri -- dev
```

Install your own normal Rust toolchain for ongoing development; `/private/tmp` is not durable storage.

## Implemented

- **New Project…** on the welcome screen lets you choose or create a folder in Finder. Elastic creates a starter `main.tex` directly inside that folder and opens it for editing.
- Open ordinary project folders; expand directories on demand and browse a bounded file-list viewport.
- **Add file** and **Add folder** create entries from paths relative to the project root, reveal their parent folders, and open new files. Parent folders must already exist; existing entries are never overwritten.
- Drag sidebar files/folders onto another folder to move them; use **Project folder** to move them back to the root. Right-click an item for Open, Reveal in Finder, New File/Folder, Cut, Copy, Paste, Duplicate, Rename, Copy Path, and Move to Trash. Right-click empty space for project-level actions. Copies get a unique name when needed; moves and renames never overwrite existing entries.
- In the file panel, use ⌘C/⌘X/⌘V for copy/cut/paste, ⌘D to duplicate, Enter or F2 to rename, and ⌘Backspace to move to Trash. Arrow keys navigate and expand/collapse folders. The file clipboard is local to the current sidebar; cross-project/Finder clipboard imports are not implemented. Shift-click selects a range; ⌘-click toggles individual items. Move, copy, cut, duplicate and Trash apply to the whole selection, excluding redundant children of selected folders. Partial failures report their paths while retaining successful changes.
- Paste clipboard images into `.tex` source to save a unique PNG under `images/` and insert a `figure` with `includegraphics`. The selected root receives `usepackage{graphicx}` if needed.
- Paste spreadsheet HTML/tab-separated cells or Markdown pipe tables as editable LaTeX `tabular` environments, with escaped special characters. **⌘ Shift V** bypasses conversion for plain text.
- **Open Folder…** selects a working folder; **Close working folder** returns to the welcome screen. The last eight folders are remembered locally, with five shown on the welcome screen.
- **Clone from GitHub…** accepts a repository URL and a parent folder, optionally forks first, and opens the completed clone.
- **Git** opens source control: branch/tracking state, remotes, changed files and text diffs, initialization, commit-all, fetch, fast-forward pull, push, and personal GitHub forks.
- Editor tabs support close buttons, middle-click close, drag reordering, and italic preview tabs. Single-clicking a file previews it; double-click the file/tab or edit it to keep it open. Closing an edited tab saves it first; a save failure keeps it open.
- **⌘P** opens Quick Open with fuzzy filename matching, keyboard selection and nested paths. **⌘⇧F** opens project search, with case matching, grouped line results and literal Replace All. Search includes unsaved open buffers; replacement retains undo history in affected tabs and saves changes with disk-version checks.
- Drag the sidebar divider to resize it, or use **⌘B** / the sidebar button to hide/show it. Width is remembered locally and files opened from search are revealed automatically. Breadcrumb folder menus browse siblings; the current LaTeX section is linked beside the filename.
- **⌘,** / the gear button opens searchable Settings, including from the welcome screen. Categories cover Appearance, Editor, Files & Saving, Workspace and PDF Viewer. App and PDF themes are independent; PDF supports Light/Dark/Follow App/System. Editor, autosave, tab/reveal and default view/zoom preferences persist locally. Manual ⌘S and save-on-close still work with autosave disabled.
- Edit UTF-8 LaTeX/BibTeX source in CodeMirror, with syntax highlighting, completions, find/replace, line numbers, and retained tab selections/undo history.
- The source editor uses the system spell-checker as you type. Right-click an underlined word for suggestions. Toggle **Check spelling** in **Settings → Editor**.
- Revision-aware autosave, atomic replacement, preserved LF/CRLF and file permissions, and pre-write external-change checks. If a save fails, choose **Compare with disk** in the status bar. Review both versions and choose which to keep. Taking the disk version creates an undoable edit. Saving the editor version checks the disk hash again. Closing the window and switching projects flush pending saves.
- Explicit root selection. Prefer `main.tex`, otherwise automatically choose only a single top-level candidate. If there are several, open the desired source and select it in **Root**.
- Local `latexmk`/pdfLaTeX compilation, cancellation of the process group, a 120-second timeout, bounded logs, and file/line diagnostics.
- Incremental build directories and stable successful PDF artifacts. Failed/cancelled builds retain the previous preview; edits during compilation mark the result out of date.
- The PDF viewer mounts visible pages and their neighbors. Type a page number and press Return to jump, or use the previous/next buttons. Zoom, fit width, text selection and PDF export work offline.
- Double-click PDF text or images to open the matching `.tex` source line. To go the other way, place the cursor in a compiled source file and choose **Show in PDF**. Elastic marks the position using SyncTeX and opens Split view when needed. Recompile after source changes to refresh the map.
- Collapse environments, multiline brace groups, and section contents using the arrows beside source line numbers; click the folded placeholder to expand again. Folding only affects display; hidden text is still saved and compiled.
- LaTeX completion uses **Tab** to accept, **↑/↓** to choose, and **Esc** to dismiss; **Enter** inserts a newline. Square brackets offer context-specific options for floats, image sizing, standard document classes, alignment, and common packages such as geometry and hyperref. Key/value options also suggest common values; custom values remain editable. These are curated suggestions, not a complete catalog of every LaTeX package.
- Completing `\begin` opens an environment picker. Choose a name such as `itemize` with Tab to insert an indented block with its matching `\end`; list templates include the first `\item`. Tab also expands a manually typed opening such as `\begin{itemize}` and moves between template fields. Completing an existing block preserves its body and closing tag. `\end` and `\end{…}` suggest the innermost open environment in the current source file, respecting nesting and ignoring comments and literal examples.
- Source/split/PDF views and a keyboard-accessible source/preview divider.

## Settings and code review

The Settings catalog is data-driven (`src/features/settings/catalog.ts`), with validated persistent values in `preferences.ts`. Adding a control requires a catalog entry, default, validator and a behavior binding. Existing saved preferences migrate with defaults for new fields.

| Category | Available controls |
| --- | --- |
| Appearance | App theme: Light, Dark, System |
| Editor | Font size, tab width, wrapping, line numbers, current-line highlighting |
| Files & Saving | Autosave, autosave delay (0.25–3 seconds), preview tabs |
| Workspace | Automatic active-file reveal, default project layout |
| PDF Viewer | Independent PDF theme, default zoom |
| LLM Editing | Enable passage reviews and selection edits, choose a provider and model, manage API keys |

PDF dark mode changes the viewer background, controls and rendered page colors. It inverts page colors, including embedded images, using a display filter. It does not change the PDF file or exported colors, reload the PDF, or reset scrolling. Use PDF Light mode when inspecting original image/chart colors. Default zoom changes apply to the current preview; default workspace layout is used the next time a project opens. Autosave retains the five-second ceiling during continuous typing. Disabling preview tabs pins existing preview tabs.

Further candidates found in the code review are TeX engine/toolchain selection (`builds.rs` currently discovers latexmk/pdfLaTeX), configurable build timeout (currently 120 seconds), search exclusions/file types (`project_index.rs`), keyboard shortcut overrides, and PDF resolution/cache limits. These require backend/validation or performance work before exposing them as working settings; they are not currently controls.

## Write and edit LaTeX with an LLM

LLM editing is off by default. In **Settings → LLM Editing**, enable it and choose a provider.

- **Local Ollama** connects to a separately running Ollama server, initially at `http://127.0.0.1:11434`. Install models through Ollama. Click **List installed models** and choose the exact tag in **Model name**, or type it directly. Elastic only needs the server URL and tag.
- **OpenAI** and **Anthropic** use your model ID and API key. **OpenAI-compatible server** accepts an API base URL, a model ID and an optional key. **Save key** stores the credential in macOS Keychain for that endpoint. **Remove key** deletes it.

### Write LaTeX

Choose **Write LaTeX** in the source toolbar to insert at the cursor or replace selected notes. On a blank source line, **⌘K** opens the same composer. Choose **From prompt**, **Prose**, **Equation**, **Table**, or **List**. Describe what to generate, or select notes as input and leave the additional instructions empty. Expand **Context** to see the selected material and any additional references the model will receive.

For example, select a few rows of measurements, choose **Table**, and press **Generate**. Inspect the proposed LaTeX, then choose **Replace selection**. For a new paragraph, place the cursor where it belongs, choose **Prose**, and enter the points to cover. **Insert** places the previewed draft at that position. Both actions support one-step undo.

### Choose what the model sees

**Context** is available in writing, inline editing and passage review. Local Ollama drafts start with **Nearby text** and **LaTeX setup** enabled. Other providers, edits and reviews start with the instruction and target alone. Expand the control to inspect the exact excerpts or change the choices before generating.

| Source | What it contributes |
| --- | --- |
| Nearby text | The current section title and up to six neighboring lines on each side of the target, capped at 1.5 KiB per side. Useful for matching terminology and continuing a paragraph. |
| LaTeX setup | Recognized document class, package, macro, operator and environment declarations from the compile root and up to two direct preamble inputs. Useful for choosing compatible table syntax or reusing a notation macro. |
| Reference keys | Literal labels and inline bibliography keys from the active source and root, plus entry keys from up to two directly declared BibTeX files. The key identifies an item. Supply the relevant finding separately when asking for a substantive claim. |

Open buffers supply their unsaved text. Elastic reads up to 32 KiB from the beginning of each closed source file and also checks the last 8 KiB of a long compile root for bibliography declarations. It follows literal project-relative paths one level deep. Each interaction keeps a snapshot so its previews and retries agree. Reopen the composer after changing a definition or bibliography to capture the latest version. Nearby excerpts include literal source, including comments within the chosen lines.

### Edit a passage

Select a passage in the source or PDF and press **⌘K** (Ctrl+K on other keyboards), or right-click **edit with LLM**. In source, a cursor on a nonempty line targets that line. The prompt opens directly below the highlighted LaTeX. Type an instruction and press **Return**, or choose **Proofread**, **Tighten** or **Format LaTeX** to generate immediately. **Shift+Return** adds a line to the instruction.

Review the diff and press **Return** to apply it as one undoable edit. Edit the instruction or choose **Try again** for another proposal. The arrows revisit earlier proposals for this passage. **Esc** stops a pending request and keeps the instruction. While reviewing or composing, **Esc** closes the prompt and returns focus to the editor.

PDF selections use SyncTeX to find the source file and line. When the preview is stale or the highlighted text has no unique literal match on that line, Elastic opens the source so you can select the exact LaTeX to edit.

### Review a passage

In the source editor, select a passage or place the cursor on a nonempty line. Choose **Review passage** in the toolbar or selection menu, or press **⌥⌘K** (Ctrl+Alt+K). Inspect the source and model, choose **Clarity**, **Argument** or **LaTeX**, then select **Request review**. The model receives the focus instruction, that passage and any references you enable in **Context**.

Each comment quotes the words it refers to. Click the quote to select it for manual editing, **Dismiss** it, or choose **Revise…** to open ⌘K with the comment as an editable instruction. **Generate** requests a replacement for that quote. Other comments follow edits elsewhere in the file. **Stop** cancels a pending review. Closing the panel discards its comments.

The [editor interaction research](LLM_INTERACTIONS.md) ranks eight interfaces for generating and editing LaTeX.

## Prototype limits

Recent folders and application settings persist between sessions. Crash recovery, external-change watching, saved tab sessions, project templates, toolchain selection and automatic compilation remain open. A Git pull refreshes open buffers. Force quit and crashes can still lose unsaved edits, including edits held during a build or Git action.

Quick Open/search index text files (`tex`, `bib`, `sty`, `cls`, `txt`, `md`, `csv`, `json`, `yaml`, `yml`), skipping hidden directories, symlinks, `node_modules`, `target` and `dist`. Indexing is limited to 10,000 files, 4,096 folders and 64 levels. Search returns up to 500 matching lines and scans at most 64 MiB per request; open-buffer overlays are limited to 32 MiB. Narrow the query if limits are reached. Replace All is disabled for truncated results or unreadable files. Search and replacement are literal, without regex or whole-word options. Multi-file replacement is not a filesystem transaction: failed saves keep affected edits in their tabs and report errors; other files may already be saved.

Clipboard images are normalized to PNG locally, limited to 20 MiB and 32 megapixels, and referenced relative to the project root used by the compiler. Undo removes the inserted source but retains the image asset. Table conversion preserves cell values rather than spreadsheet formulas or styling; merged HTML cells become a rectangular grid with blank covered cells. Markdown column alignment is preserved. Tables over 10,000 cells and malformed text tables fall back to normal text paste. Image-only screenshots of tables remain images; OCR is not included. Tables use standard `tabular`, so wide/long tables may need manual layout adjustments.

File operations save open buffers first and pause source editing while changing disk paths. Moving or renaming a folder updates its open tabs and selected root without losing editor history. Trash closes affected tabs after saving; restore items through Finder's Trash. LaTeX `input`, bibliography and image references inside source text are not rewritten, so update those paths after moving their targets. Symbolic-link file operations are rejected, and copying is limited to 10,000 items or 1 GiB per action; use Finder for larger transfers.

The preview compares editor revisions and the selected root; external programs can still change compiler inputs without detection. The preview does not expose PDF annotations/forms. SyncTeX maps positions to source lines rather than exact characters; custom macros or figures can map to a nearby defining line. Recompile PDFs made before this feature to publish their matching SyncTeX map. Source files are limited to 16 MiB. Full logs rotate in the managed build directory (32 MiB maximum per build); the UI keeps a 64 KiB tail. Incremental caches live in the OS application-cache directory for `dev.elastic.editor`; cache-wide quota eviction remains to be implemented. The latest PDF and SyncTeX artifact pair replaces the previous pair, but orphaned artifacts after an interrupted session are not yet scavenged.

Compile only trusted projects. Shell escape and automatic latexmk configuration loading are disabled, but the external TeX process is not a filesystem sandbox. Ordinary source editing, compilation, and preview work offline; dependencies and TeX packages must already be installed for offline operation. Git remote actions, GitHub account/fork actions, model listing and LLM edits use networking when requested.

## Working with GitHub

1. Choose **Clone from GitHub…** on the welcome screen or **Clone…** in a workspace. Paste `https://github.com/owner/repository` (SSH URLs also work), choose its parent folder, and confirm the new working-folder name. Existing folders are never overwritten.
2. For private HTTPS repositories, Elastic reuses configured Git credential helpers and adds installed GitHub CLI as a per-command fallback. Forking requires GitHub CLI. If needed, install `gh` and run `gh auth login --hostname github.com` in a terminal once; **Check GitHub sign-in** verifies that connection. Elastic does not implement its own login/token storage. SSH clones use your SSH agent and known-host configuration.
3. In **Git**, review the changed-file list/diffs, enter your own message, and choose **Commit all changes**. This stages all current non-ignored changes. Git must already have your `user.name` and `user.email`; Elastic never substitutes an identity. Existing commit hooks and signing configuration are respected, so interactive hooks/signing may need terminal use.
4. Select a remote before **Fetch**, **Pull**, or **Push**. Pull targets the current branch on that remote, requires a clean working folder, and fast-forwards only. Push publishes existing commits to that same branch and establishes tracking. Counts describe the tracking branch as of the last fetch; unsaved/uncommitted changes are not published by Push.
5. **Fork on GitHub** creates your personal fork and adds it as `fork`, preserving `origin`. Select `fork` to push there. The fork-and-clone checkbox instead clones your fork as `origin` and connects the original repository as `upstream`.

Open the repository root to use source control; opening a subdirectory intentionally does not grant access to its enclosing repository's Git operations. There is no force push, auto-stash, destructive reset, granular staging, branch switcher, or automatic merge resolution. Resolve divergent branches/conflicts in a terminal or Git client and refresh. Git actions are cancellable and have a 180-second per-process timeout; failed/cancelled clone folders are retained, and a remote fork may already exist even if cloning fails. Check the reported paths before retrying.

Git actions flush pending saves first. While a pull updates files, source editing pauses; afterwards open buffers refresh and the previous PDF is invalidated. The same refresh runs after an interrupted pull. If reading refreshed files fails, existing buffers are retained and editing/builds remain paused until **Retry reload** succeeds. Other Git actions allow typing while deferring autosave until completion.

## Verification

```sh
npm test                       # Save ordering, conflicts, coalescing, build barrier
npm run build                  # Type checking and production bundle
cargo test --manifest-path src-tauri/Cargo.toml
cargo test --manifest-path src-tauri/Cargo.toml -- --ignored  # Real local TeX test
npx playwright install chromium # One-time browser setup
npm run test:browser
npm run fixtures               # Generate synthetic 20-/300-page and large-source inputs
```

To use an existing Chrome installation for browser tests:

```sh
ELASTIC_CHROME='/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' npm run test:browser
```

The browser tests use an explicit test-only IPC bridge for compile/Git results, plus the actual bundled PDF engine/worker. Rust integration tests exercise real latexmk and real Git against temporary local bare repositories. Fork tests use a fake GitHub CLI; they never create a real fork or push to GitHub. Tests cover malformed URLs, destination collisions, filenames/renames, commit/push/pull, divergence, cancellation, recent-folder history, and buffer reconciliation. A native packaged-app smoke test has also verified project opening, multi-file compilation, and PDF display.

To exercise drafting, inline editing and passage review with synthetic passages, start Ollama locally and substitute an installed model tag in this command.

```sh
ELASTIC_TEST_MODEL='your-model:tag' cargo test --manifest-path src-tauri/Cargo.toml with_installed_ollama_model -- --ignored
```

For bounded editor transaction samples, load the browser sample with `?perf=1` and call `window.elasticPerformance()` in developer tools. These timings measure synchronous JavaScript work, not input-to-visible-character latency. Release acceptance requires the native measurements described in [the baseline record](tests/performance/BASELINE.md).

## Structure

`src/app/Workspace.tsx` composes the workspace. `useBuild.ts` owns compilation, queued rebuilds and preview freshness; `useProjectActions.ts` coordinates file actions, replacement and Git refreshes. Both use `ProjectOperations`, the single owner of the disk-operation lease and autosave barrier. New operations must use this guard and release it on failure. A failed pull reload keeps autosave and editing paused until a guarded retry succeeds.

`src/features` contains the editor, project, preview, build-panel and Git components; `src/shared/contracts` defines workspace IPC types. CodeMirror owns document text and undo history. PDF page geometry lives in the pure `preview/layout.ts` module, is memoized by document/width/zoom, and uses binary search to locate the visible range. Stable preview callbacks keep source/status changes from rebuilding page layouts. `render-queue.ts` serializes canvas/text rendering independently of geometry.

Rust `lib.rs` only wires the application and command registry. `app_state.rs` owns shared native state; `commands/{projects,files,search,builds,preview,git}.rs` adapt IPC requests to the domain services. The existing `projects`, `builds`, `git`, and `persistence` modules retain their filesystem, process and repository logic. Keep command names and payloads compatible with `src/shared/contracts/backend.ts` when moving handlers.

Tests cover persistence/process invariants, operation exclusion and recovery, mixed-size PDF visibility, and the integrated editor workflows. The opt-in `pdf-layout` performance sample can verify layout reuse during typing and scrolling; it does not measure native input latency or total process memory.
