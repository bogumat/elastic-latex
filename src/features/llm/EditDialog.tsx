import { useMemo, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { diffWordsWithSpace } from 'diff';
import { Modal } from '../../shared/Modal';
import type { Documents } from '../editor/documents';
import { applyReplacement, verifyTarget, type EditTarget } from './selection';
import { providers, type LlmSettings } from './preferences';

export default function EditDialog({
  documents,
  target,
  settings,
  onClose,
}: {
  documents: Documents;
  target: EditTarget;
  settings: LlmSettings;
  onClose: () => void;
}) {
  const [instruction, setInstruction] = useState('');
  const [replacement, setReplacement] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { provider, profiles } = settings;
  const { endpoint, model } = profiles[provider];
  const diff = useMemo(
    () =>
      replacement === undefined
        ? undefined
        : diffWordsWithSpace(target.source, replacement, { timeout: 60 }),
    [target.source, replacement],
  );
  async function generate() {
    setError('');
    setReplacement(undefined);
    setBusy(true);
    try {
      verifyTarget(documents, target);
      const result = await invoke<string>('generate_llm_edit', {
        connection: { provider, endpoint },
        model,
        instruction,
        source: target.source,
      });
      setReplacement(result);
    } catch (reason) {
      setError(String(reason));
    } finally {
      setBusy(false);
    }
  }
  function apply() {
    if (replacement === undefined) return;
    try {
      applyReplacement(documents, target, replacement);
      onClose();
    } catch (reason) {
      setError(String(reason));
    }
  }
  return (
    <Modal title="Edit with LLM" onClose={onClose} className="llm-dialog">
      <p>
        {providers[provider]} · {model || 'Choose a model in Settings'}
        {endpoint && <> · {endpoint}</>}
      </p>
      <h3>{target.path} · Selected LaTeX</h3>
      <pre>{target.source}</pre>
      <label htmlFor="edit-instruction">What would you like to change?</label>
      <textarea
        id="edit-instruction"
        data-autofocus
        rows={3}
        value={instruction}
        disabled={busy}
        onChange={(e) => {
          setInstruction(e.target.value);
          setReplacement(undefined);
        }}
      />
      {replacement !== undefined && (
        <>
          <h3>{replacement === target.source ? 'No changes proposed' : 'Proposed changes'}</h3>
          <pre>
            {diff
              ? diff.map((part, index) =>
                  part.added ? (
                    <ins key={index}>{part.value}</ins>
                  ) : part.removed ? (
                    <del key={index}>{part.value}</del>
                  ) : (
                    part.value
                  ),
                )
              : replacement}
          </pre>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Waiting for the model…</p>}
      <footer>
        <button onClick={onClose}>Discard</button>
        <button
          disabled={busy || !model.trim() || !instruction.trim()}
          onClick={() => void generate()}
        >
          {replacement === undefined ? 'Generate' : 'Try again'}
        </button>
        {replacement !== undefined && (
          <button className="primary" disabled={replacement === target.source} onClick={apply}>
            Apply
          </button>
        )}
      </footer>
    </Modal>
  );
}
