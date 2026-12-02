import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { ProposalDiff } from './ProposalDiff';
import type { Documents } from '../editor/documents';
import { applyReplacement, type EditTarget } from './selection';
import { providers, type LlmSettings } from './preferences';
import { attachEdit } from './inline-anchor';

import { useModelRequest } from './useModelRequest';

const suggestions = [
  ['Proofread', 'Correct spelling, grammar and punctuation. Preserve the meaning and LaTeX.'],
  ['Tighten', 'Make the prose more concise while preserving its meaning and LaTeX.'],
  ['Format LaTeX', 'Format the LaTeX source for readability. Preserve the rendered content.'],
];
type Proposal = { instruction: string; text: string };
export default function InlineEdit({
  documents,
  target,
  settings,
  initialInstruction = '',
  onClose,
  onError,
  onSettings,
}: {
  documents: Documents;
  target: EditTarget;
  settings: LlmSettings;
  initialInstruction?: string;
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
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [index, setIndex] = useState(0);
  const [error, setError] = useState('');
  const { provider, profiles } = settings;
  const { model, endpoint } = profiles[provider];
  const proposal = proposals[index];
  const reviewing = !!proposal && proposal.instruction === instruction;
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
    if (busy || !model.trim() || !prompt.trim() || !anchor.current) return;
    setInstruction(prompt);
    setError('');
    input.current?.focus({ preventScroll: true });
    void request.run(
      (requestId) =>
        invoke<string>('generate_llm_edit', {
          connection: { provider, endpoint },
          model,
          instruction: prompt,
          source: anchor.current!.current().source,
          requestId,
        }),
      (text) => {
        anchor.current!.current();
        setProposals([...proposals, { instruction: prompt, text }]);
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
    setError('');
    input.current?.focus({ preventScroll: true });
  }
  return createPortal(
    <section className="inline-edit" aria-label="Edit with LLM" onKeyDown={keyDown}>
      <header>
        <strong>Edit with LLM</strong>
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
      <textarea
        ref={input}
        rows={1}
        title="Return to generate or apply · Shift+Return for a new line"
        aria-label="What would you like to change?"
        placeholder="What would you like to change?"
        value={instruction}
        readOnly={busy}
        onChange={(e) => setInstruction(e.target.value)}
      />
      {proposal && proposal.text !== target.source && (
        <ProposalDiff original={target.source} proposed={proposal.text} />
      )}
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
            {!instruction && !proposal && (
              <div className="llm-presets">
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
              disabled={!instruction.trim()}
              onClick={primary}
            >
              {reviewing ? (proposal.text === target.source ? 'Try again' : 'Apply') : 'Generate'}{' '}
              <kbd>↵</kbd>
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
