import { useLayoutEffect, useRef, useState } from 'react';
import { EditorView } from '@codemirror/view';
import { invoke } from '@tauri-apps/api/core';
import type { Documents } from '../editor/documents';
import { attachReview } from './inline-anchor';
import { providers, type LlmSettings } from './preferences';
import type { EditTarget } from './selection';
import { RequestContext, useRequestContext } from './RequestContext';
import { useModelRequest } from './useModelRequest';

interface ReviewNote {
  quote: string;
  comment: string;
}

export default function PassageReview({
  documents,
  root,
  target,
  settings,
  onClose,
  onRevise,
  onSettings,
}: {
  documents: Documents;
  root: string;
  target: EditTarget;
  settings: LlmSettings;
  onClose: () => void;
  onRevise: (target: EditTarget, instruction: string) => void;
  onSettings: () => void;
}) {
  const [focus, setFocus] = useState('clarity');
  const [notes, setNotes] = useState<(ReviewNote | null)[]>();
  const [error, setError] = useState('');
  const [changed, setChanged] = useState<boolean[]>([]);
  const anchor = useRef<ReturnType<typeof attachReview>>(undefined);
  const submit = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLElement>(null);
  const { busy, run, stop } = useModelRequest();
  const context = useRequestContext(documents, target, root, settings, false);
  const { provider, profiles } = settings;
  const { endpoint, model } = profiles[provider];

  useLayoutEffect(() => {
    try {
      anchor.current = attachReview(documents, target, (ranges) => {
        setChanged(ranges);
        stop();
      });
      submit.current?.focus({ preventScroll: true });
    } catch (reason) {
      setError(String(reason));
    }
    return () => {
      anchor.current?.detach();
      anchor.current = undefined;
    };
  }, [documents, target, stop]);
  useLayoutEffect(() => {
    if (notes && document.activeElement === document.body) {
      const next =
        panel.current?.querySelector<HTMLButtonElement>('.review-quote:enabled') ??
        panel.current?.querySelector<HTMLButtonElement>('header button');
      next?.focus({ preventScroll: true });
    }
  }, [notes]);

  function review() {
    setError('');
    void run(
      (requestId) =>
        invoke<ReviewNote[]>('review_llm_passage', {
          connection: { provider, endpoint },
          model,
          focus,
          source: anchor.current!.current().source,
          ...(context.data && { context: context.data }),
          requestId,
        }),
      (result) => {
        const passage = anchor.current!.current();
        anchor.current = attachReview(
          documents,
          passage,
          setChanged,
          result.map((note) => note.quote),
        );
        setNotes(result);
      },
      setError,
    );
  }

  function visit(index: number, instruction?: string) {
    try {
      const quote = anchor.current!.current(index);
      setError('');
      documents.edit(quote.file, {
        selection: { anchor: quote.from, head: quote.to },
        effects: EditorView.scrollIntoView(quote.from, { y: 'center' }),
      });
      if (instruction) onRevise(quote, instruction);
      else documents.focus(quote.file);
    } catch (reason) {
      setError(String(reason));
    }
  }

  const remaining = notes?.filter(Boolean).length;
  return (
    <section
      ref={panel}
      className="passage-review"
      aria-label="Passage review"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (busy) stop();
        else onClose();
      }}
    >
      <header>
        <strong>Passage review</strong>
        <small title={[providers[provider], model, endpoint].filter(Boolean).join(' · ')}>
          {providers[provider]}
          {model && ' · ' + model}
        </small>
        <button aria-label="Close passage review" title="Close (Esc)" onClick={onClose}>
          ×
        </button>
      </header>
      {notes === undefined ? (
        <>
          <RequestContext context={context} target={target} busy={busy} />
          <div className="review-actions">
            <label>
              Focus{' '}
              <select
                value={focus}
                disabled={busy}
                onChange={(event) => setFocus(event.target.value)}
              >
                <option value="clarity">Clarity</option>
                <option value="argument">Argument</option>
                <option value="latex">LaTeX</option>
              </select>
            </label>
            {busy && <span role="status">Reviewing…</span>}
            {model.trim() ? (
              <button
                className="primary"
                ref={submit}
                onClick={busy ? stop : review}
                disabled={context.waiting || changed[0] || (!anchor.current && !!error)}
              >
                {busy ? 'Stop' : 'Request review'}
              </button>
            ) : (
              <button ref={submit} onClick={onSettings}>
                Choose a model in Settings
              </button>
            )}
          </div>
          {changed[0] && (
            <p role="status">The passage changed. Select it again and reopen Review passage.</p>
          )}
        </>
      ) : (
        <>
          <span className={remaining ? 'llm-announcement' : undefined} role="status">
            {remaining
              ? `${remaining} review comments`
              : notes.length
                ? 'All comments dismissed.'
                : 'The model flagged no issues for this focus.'}
          </span>
          {!!remaining && (
            <ul>
              {notes.map(
                (note, index) =>
                  note && (
                    <li key={note.quote}>
                      <button
                        className="review-quote"
                        title="Show quoted source"
                        disabled={changed[index]}
                        onClick={() => visit(index)}
                      >
                        {note.quote}
                      </button>
                      <p>{note.comment}</p>
                      <div className="review-actions">
                        {changed[index] ? (
                          <span>Source changed</span>
                        ) : (
                          <button onClick={() => visit(index, note.comment)}>Revise…</button>
                        )}
                        <button
                          onClick={() => {
                            anchor.current?.dismiss(index);
                            setNotes(notes.map((item, i) => (i === index ? null : item)));
                            setError('');
                          }}
                        >
                          Dismiss
                        </button>
                      </div>
                    </li>
                  ),
              )}
            </ul>
          )}
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
