import { Text } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import type { Document, Documents } from '../editor/documents';

export interface EditTarget {
  file: Document;
  doc: Text;
  path: string;
  revision: number;
  from: number;
  to: number;
  source: string;
}
export function capture(file: Document, from: number, to: number): EditTarget {
  return {
    file,
    doc: file.state.doc,
    path: file.path,
    revision: file.revision,
    from,
    to,
    source: file.state.doc.sliceString(from, to),
  };
}

export function sourceTarget(file: Document, action: 'edit' | 'write' | 'review' = 'review') {
  const { main, ranges } = file.state.selection;
  if (ranges.length !== 1) return;
  if (!main.empty || action === 'write') return capture(file, main.from, main.to);
  const line = file.state.doc.lineAt(main.head);
  if (action === 'edit' && !line.text.trim()) return capture(file, main.head, main.head);
  if (line.text.trim()) return capture(file, line.from, line.to);
}

export function fitsModelPassage(source: string) {
  const byteLimit = 128 * 1024;
  return source.length <= byteLimit && new TextEncoder().encode(source).length <= byteLimit;
}

// SyncTeX identifies a line, so only accept a unique literal match on that line.
// Wrapped, expanded and cross-line passages can be refined in the source editor.
export function matchPdfText(file: Document, number: number, text: string) {
  if (!text.trim() || number < 1 || number > file.state.doc.lines) return;
  const line = file.state.doc.line(number);
  const index = line.text.indexOf(text);
  if (index < 0 || index !== line.text.lastIndexOf(text)) return;
  return capture(file, line.from + index, line.from + index + text.length);
}

export function verifyTarget(documents: Documents, target: EditTarget) {
  if (
    documents.files.get(target.path) !== target.file ||
    target.revision !== target.file.revision
  ) {
    throw new Error('The source file changed. Select the passage again to request a fresh edit.');
  }
}
export function applyReplacement(documents: Documents, target: EditTarget, replacement: string) {
  verifyTarget(documents, target);
  const insert = Text.of(replacement.split(/\r\n?|\n/));
  documents.edit(target.file, {
    changes: { from: target.from, to: target.to, insert },
    selection: target.from === target.to ? { anchor: target.from + insert.length } : undefined,
    annotations: isolateHistory.of('full'),
    userEvent: 'input.llm',
  });
}

export function isEditShortcut(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>,
) {
  return (
    (event.metaKey || event.ctrlKey) &&
    !event.altKey &&
    !event.shiftKey &&
    event.key.toLowerCase() === 'k'
  );
}
