import { Compartment, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import type { Documents } from '../editor/documents';
import { capture, verifyTarget, type EditTarget } from './selection';

const slot = new Compartment();
class EditWidget extends WidgetType {
  private observer?: ResizeObserver;
  constructor(private host: HTMLElement) {
    super();
  }
  toDOM(view: EditorView) {
    this.host.className = 'llm-widget';
    this.observer = new ResizeObserver(() => view.requestMeasure());
    this.observer.observe(this.host);
    return this.host;
  }
  destroy() {
    this.observer?.disconnect();
  }
}

// Keep the review UI outside the document text and undo history. Edits elsewhere
// move the anchor. Touching the passage invalidates any outstanding proposal.
export function attachEdit(documents: Documents, target: EditTarget, host: HTMLElement) {
  verifyTarget(documents, target);
  const { file } = target;
  const widget = new EditWidget(host);
  const field = StateField.define({
    create: () => ({ from: target.from, to: target.to, changed: false }),
    update(range, transaction) {
      if (!transaction.docChanged) return range;
      let changed = range.changed;
      transaction.changes.iterChangedRanges((from, to) => {
        if (from < range.to && to > range.from) changed = true;
      });
      const from = transaction.changes.mapPos(range.from, 1);
      return { from, to: Math.max(from, transaction.changes.mapPos(range.to, -1)), changed };
    },
    provide: (field) =>
      EditorView.decorations.compute([field], (state) => {
        const { from, to, changed } = state.field(field);
        const after = state.doc.lineAt(Math.max(from, to - 1)).to;
        const marks =
          !changed && from < to ? [Decoration.mark({ class: 'llm-target' }).range(from, to)] : [];
        return Decoration.set(
          [...marks, Decoration.widget({ widget, block: true, side: 1 }).range(after)],
          true,
        );
      }),
  });
  documents.edit(file, {
    effects: [
      slot.get(file.state) === undefined
        ? StateEffect.appendConfig.of(slot.of(field))
        : slot.reconfigure(field),
      EditorView.scrollIntoView(target.to, { y: 'nearest' }),
    ],
  });
  return {
    current() {
      const range = file.state.field(field, false);
      if (!range || range.changed || documents.files.get(target.path) !== file)
        throw new Error('This passage changed. Select it again and press ⌘K for a fresh edit.');
      return capture(file, range.from, range.to);
    },
    detach() {
      if (file.state.field(field, false)) documents.edit(file, { effects: slot.reconfigure([]) });
    },
  };
}
