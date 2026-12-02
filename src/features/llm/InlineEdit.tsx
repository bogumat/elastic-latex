import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { ProposalDiff } from './ProposalDiff';
import type { Documents } from '../editor/documents';
import { applyReplacement, type EditTarget } from './selection';
import { providers, type LlmSettings } from './preferences';
import { attachEdit } from './inline-anchor';
import { RequestContext, useRequestContext } from './RequestContext';
import type { ContextGroup } from './context';
import { useModelRequest } from './useModelRequest';

const suggestions = [
  ['Proofread', 'Correct spelling, grammar and punctuation. Preserve the meaning and LaTeX.'],
  ['Tighten', 'Make the prose more concise while preserving its meaning and LaTeX.'],
  ['Format LaTeX', 'Format the LaTeX source for readability. Preserve the rendered content.'],
];
const formats = {
  auto: ['From prompt', 'Describe the LaTeX to write…'],
  prose: ['Prose', 'Enter the points you want the paragraph to make…'],
  equation: ['Equation', 'Describe the equation and its notation…'],
  table: ['Table', 'Enter column headings and rows…'],
  list: ['List', 'Enter the items and their order…'],
} as const;
type LatexFormat = keyof typeof formats;
type Proposal = {
  instruction: string;
  text: string;
  format: LatexFormat;
  contextGroups: ContextGroup[];
};
export default function InlineEdit({
  documents,
  target,
  settings,
  root,
  initialInstruction = '',
  initialCompose = false,
  onClose,
  onError,
  onSettings,
}: {
  documents: Documents;
  target: EditTarget;
  settings: LlmSettings;
  root: string;
  initialInstruction?: string;
  initialCompose?: boolean;
  onClose: () => void;
  onError: (message: string) => void;
  onSettings: () => void;
}) {
  const [host] = useState(() => document.createElement('div'));
  const anchor = useRef<ReturnType<typeof attachEdit>>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useModelRequest();
  const { busy, stop: stopRequest } = request;
  const [instruction, setInstruction] = useState(initialInstruction);
  const inserting = target.from === target.to;
  const [compose, setCompose] = useState(initialCompose || inserting);
  const [format, setFormat] = useState<LatexFormat>('auto');
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const { provider, profiles } = settings;
  const { model, endpoint } = profiles[provider];
  const context = useRequestContext(documents, target, root, settings, compose);
  const proposal = proposals[index];
  const reviewing =
    !!proposal &&
    proposal.instruction === instruction &&
    proposal.format === format &&
    proposal.contextGroups.join() === context.enabled.join();
  const hasNotes = compose && !!target.source.trim();
  const title = compose ? 'Write LaTeX' : 'Edit with LLM';
  useLayoutEffect(() => {
    stopRequest();
    setProposals([]);
    setIndex(0);
    setError('');
  }, [provider, model, endpoint, stopRequest]);

  const close = useRef(onClose);
  close.current = onClose;
  useLayoutEffect(() => {
    try {
      anchor.current = attachEdit(documents, target, host);
    } catch (reason) {
      onError(String(reason));
      close.current();
      return;
    }
    const frame = requestAnimationFrame(() => {
      if (!host.isConnected || document.querySelector('dialog[open]')) return;
      input.current?.focus({ preventScroll: true });
      host.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    });
    return () => {
      cancelAnimationFrame(frame);
      anchor.current?.detach();
      anchor.current = undefined;
    };
  }, [documents, target, host, onError]);
  useEffect(() => {
    if (host.contains(document.activeElement))
      host.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [host, proposal, error]);

  function stop() {
    stopRequest();
    input.current?.focus();
  }
  function generate(prompt: string) {
    if (
      busy ||
      context.waiting ||
      !model.trim() ||
      (!prompt.trim() && !hasNotes) ||
      !anchor.current
    )
      return;
    setInstruction(prompt);
    setError('');
    input.current?.focus({ preventScroll: true });
    void request.run(
      (requestId) =>
        invoke<string>('generate_llm_edit', {
          connection: { provider, endpoint },
          model,
          instruction: prompt,
          ...(compose && { format }),
          source: anchor.current!.current().source,
          ...(context.data && { context: context.data }),
          requestId,
        }),
      (text) => {
        anchor.current!.current();
        setProposals([
          ...proposals,
          { instruction: prompt, text, format, contextGroups: context.enabled },
        ]);
        setIndex(proposals.length);
      },
      setError,
    );
  }
  function apply() {
    if (!proposal || !anchor.current || busy) return;
    try {
      applyReplacement(documents, anchor.current.current(), proposal.text);
      onClose();
    } catch (reason) {
      setError(String(reason));
    }
  }
  function primary() {
    if (context.waiting) return;
    if (reviewing && proposal.text !== target.source) apply();
    else void generate(instruction);
  }
  function keyDown(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      if (busy) stop();
      else onClose();
    } else if (event.target === input.current && event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      event.stopPropagation();
      if (!event.repeat && !busy) primary();
    }
  }
  function showProposal(next: number) {
    setIndex(next);
    setInstruction(proposals[next].instruction);
    setFormat(proposals[next].format);
    context.setChoices(proposals[next].contextGroups);
    setError('');
    input.current?.focus({ preventScroll: true });
  }
  let primaryLabel = 'Generate';
  if (reviewing) {
    if (proposal.text === target.source) primaryLabel = 'Try again';
    else if (inserting) primaryLabel = 'Insert';
    else primaryLabel = compose ? 'Replace selection' : 'Apply';
  }
  return createPortal(
    <section className="inline-edit" aria-label={title} onKeyDown={keyDown}>
      <header>
        <strong>{title}</strong>
        <span
          className="llm-model"
          title={[providers[provider], model, endpoint].filter(Boolean).join(' · ')}
        >
          {providers[provider]}
          {model && ' · ' + model}
        </span>
        <button className="llm-close" title="Discard (Esc)" aria-label="Discard" onClick={onClose}>
          ×
        </button>
      </header>
      {compose && (
        <div className="llm-draft-options">
          <label>
            Format{' '}
            <select
              value={format}
              disabled={busy}
              onChange={(e) => setFormat(e.target.value as LatexFormat)}
            >
              {Object.entries(formats).map(([key, [label]]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <span>{inserting ? 'Insert at cursor' : 'Replace selection'}</span>
        </div>
      )}
      <RequestContext context={context} target={target} busy={busy} />
      <textarea
        ref={input}
        rows={1}
        title="Return to generate or apply · Shift+Return for a new line"
        aria-label={compose ? 'Draft instructions' : 'What would you like to change?'}
        placeholder={
          compose
            ? hasNotes
              ? 'Additional instructions (optional)…'
              : formats[format][1]
            : 'What would you like to change?'
        }
        value={instruction}
        readOnly={busy}
        onChange={(e) => setInstruction(e.target.value)}
      />
      {reviewing &&
        proposal.text !== target.source &&
        (inserting ? (
          <div className="llm-diff">
            <pre className="llm-draft-preview" aria-label="Generated LaTeX">
              {proposal.text}
            </pre>
          </div>
        ) : (
          <ProposalDiff original={target.source} proposed={proposal.text} />
        ))}
      {error && <p role="alert">{error}</p>}
      <footer>
        {!model.trim() ? (
          <button onClick={onSettings}>Choose a model in Settings</button>
        ) : busy ? (
          <>
            <span role="status">Generating…</span>
            <button onClick={stop}>
              Stop <kbd>Esc</kbd>
            </button>
          </>
        ) : (
          <>
            {!compose && !instruction && !proposal && (
              <div className="llm-presets">
                <button
                  onClick={() => {
                    setCompose(true);
                    input.current?.focus();
                  }}
                >
                  Write LaTeX…
                </button>
                {suggestions.map(([name, prompt]) => (
                  <button key={name} onClick={() => void generate(prompt)}>
                    {name}
                  </button>
                ))}
              </div>
            )}
            {proposals.length > 1 && (
              <div className="llm-versions">
                <button
                  aria-label="Previous proposal"
                  disabled={index === 0}
                  onClick={() => showProposal(index - 1)}
                >
                  ‹
                </button>
                <span>
                  {index + 1}/{proposals.length}
                </span>
                <button
                  aria-label="Next proposal"
                  disabled={index === proposals.length - 1}
                  onClick={() => showProposal(index + 1)}
                >
                  ›
                </button>
              </div>
            )}
            {reviewing && proposal.text !== target.source && (
              <button onClick={() => void generate(instruction)}>Try again</button>
            )}
            {reviewing && proposal.text === target.source && (
              <span role="status">No changes proposed</span>
            )}
            <button
              className="primary llm-primary"
              disabled={context.waiting || (!instruction.trim() && !hasNotes)}
              onClick={primary}
            >
              {primaryLabel} <kbd>↵</kbd>
            </button>
          </>
        )}
      </footer>
      <span className="llm-announcement" role="status">
        {proposal && !busy ? 'Proposal ready for review.' : ''}
      </span>
    </section>,
    host,
  );
}
