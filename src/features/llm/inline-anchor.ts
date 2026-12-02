import { Compartment, StateEffect, StateField, type ChangeDesc } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import type { Documents } from '../editor/documents';
import { capture, verifyTarget, type EditTarget } from './selection';

const editSlot = new Compartment();
const reviewSlot = new Compartment();
class InsertionPoint extends WidgetType {
  toDOM() {
    const marker = document.createElement('span');
    marker.className = 'llm-insertion-point';
    marker.setAttribute('aria-hidden', 'true');
    return marker;
  }
}
const insertionPoint = Decoration.widget({ widget: new InsertionPoint(), side: 1 });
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

interface Anchor {
  from: number;
  to: number;
  changed: boolean;
}

function mapAnchor(range: Anchor, changes: ChangeDesc): Anchor {
  let changed = range.changed;
  changes.iterChangedRanges((from, to) => {
    if (
      range.from === range.to
        ? from <= range.from && to >= range.to
        : from < range.to && to > range.from
    )
      changed = true;
  });
  const from = changes.mapPos(range.from, 1);
  return { from, to: Math.max(from, changes.mapPos(range.to, -1)), changed };
}

function attachRanges(
  documents: Documents,
  target: EditTarget,
  ranges: { from: number; to: number }[],
  slot: Compartment,
  className: string,
  widget?: EditWidget,
  onChange?: (changed: boolean[]) => void,
) {
  verifyTarget(documents, target);
  const { file } = target;
  const dismiss = StateEffect.define<number>();
  const field = StateField.define({
    create: () => ranges.map(({ from, to }) => ({ from, to, changed: false })),
    update(anchors, transaction) {
      if (transaction.docChanged) anchors = anchors.map((a) => mapAnchor(a, transaction.changes));
      for (const effect of transaction.effects) {
        if (effect.is(dismiss)) {
          anchors = anchors.map((a, i) => (i === effect.value ? { ...a, changed: true } : a));
        }
      }
      return anchors;
    },
    provide: (field) =>
      EditorView.decorations.compute([field], (state) => {
        const anchors = state.field(field);
        const marks = anchors
          .filter((a) => !a.changed && a.from < a.to)
          .map((a) => Decoration.mark({ class: className }).range(a.from, a.to));
        if (widget) {
          const { from, to, changed } = anchors[0];
          if (!changed && from === to) marks.push(insertionPoint.range(from));
          const after = state.doc.lineAt(Math.max(from, to - 1)).to;
          marks.push(Decoration.widget({ widget, block: true, side: 1 }).range(after));
        }
        return Decoration.set(marks, true);
      }),
  });
  const tracking = onChange
    ? [
        field,
        EditorView.updateListener.of((update) => {
          if (!update.docChanged) return;
          const before = update.startState.field(field);
          const after = update.state.field(field);
          if (after.some((range, index) => range.changed !== before[index].changed))
            onChange(after.map((range) => range.changed));
        }),
      ]
    : field;
  documents.edit(file, {
    effects: [
      slot.get(file.state) === undefined
        ? StateEffect.appendConfig.of(slot.of(tracking))
        : slot.reconfigure(tracking),
      ...(widget ? [EditorView.scrollIntoView(target.to, { y: 'nearest' })] : []),
    ],
  });
  return {
    current(index = 0) {
      const range = file.state.field(field, false)?.[index];
      if (!range || range.changed || documents.files.get(target.path) !== file)
        throw new Error(
          target.from === target.to
            ? 'The insertion point changed. Place the cursor and open Write LaTeX again.'
            : 'This passage changed. Select it again to request a fresh review or edit.',
        );
      return capture(file, range.from, range.to);
    },
    dismiss(index: number) {
      if (file.state.field(field, false)) documents.edit(file, { effects: dismiss.of(index) });
    },
    detach() {
      if (file.state.field(field, false)) documents.edit(file, { effects: slot.reconfigure([]) });
    },
  };
}

export function attachEdit(documents: Documents, target: EditTarget, host: HTMLElement) {
  return attachRanges(documents, target, [target], editSlot, 'llm-target', new EditWidget(host));
}

export function attachReview(
  documents: Documents,
  target: EditTarget,
  onChange: (changed: boolean[]) => void,
  quotes?: string[],
) {
  const ranges = quotes?.map((quote) => {
    const index = target.source.indexOf(quote);
    if (!quote || index < 0 || index !== target.source.lastIndexOf(quote))
      throw new Error('A review comment could not be located in the selected passage.');
    const from = target.from + index;
    return { from, to: from + quote.length };
  }) ?? [target];
  return attachRanges(
    documents,
    target,
    ranges,
    reviewSlot,
    'llm-review-target',
    undefined,
    onChange,
  );
}
