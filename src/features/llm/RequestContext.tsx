import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { Documents } from '../editor/documents';
import type { EditTarget } from './selection';
import type { LlmSettings } from './preferences';
import {
  collectContext,
  groups,
  selectedContext,
  snapshotInputs,
  type ContextGroup,
  type ModelContext,
  type SourceWindow,
} from './context';

const groupNames: Record<ContextGroup, string> = {
  nearby: 'Nearby text',
  setup: 'LaTeX setup',
  keys: 'Reference keys',
};
const fieldNames: Record<keyof ModelContext, string> = {
  section: 'Section',
  before: 'Before target',
  after: 'After target',
  setup: 'Declarations',
  labels: 'Labels',
  citationKeys: 'Citation keys',
};
const groupOrder = Object.keys(groups) as ContextGroup[];

export function useRequestContext(
  documents: Documents,
  target: EditTarget,
  root: string,
  settings: LlmSettings,
  composing: boolean,
) {
  // One snapshot per interaction. The preview and retries use the same unsaved buffers.
  const [snapshot] = useState(() => snapshotInputs(target, documents, root));
  const [result, setResult] = useState<Awaited<ReturnType<typeof collectContext>>>();
  const [inspected, setInspected] = useState(false);
  const collect = inspected || (composing && settings.provider === 'ollama');
  useEffect(() => {
    if (!collect || result) return;
    let current = true;
    void collectContext(snapshot, (path, includeTail) =>
      invoke<SourceWindow>('read_llm_source_window', {
        includeTail,
        projectId: documents.projectId,
        path,
      }),
    ).then((value) => {
      if (current) setResult(value);
    });
    return () => {
      current = false;
    };
  }, [collect, result, documents, snapshot]);
  const available: ModelContext = result?.data ?? snapshot.nearby;
  const destination = JSON.stringify([
    settings.provider,
    settings.profiles[settings.provider].endpoint,
  ]);
  const [override, setOverride] = useState<{ destination: string; choices: ContextGroup[] }>();
  const choices: ContextGroup[] =
    override?.destination === destination
      ? override.choices
      : composing && settings.provider === 'ollama'
        ? ['nearby', 'setup']
        : [];
  const enabled = groupOrder.filter(
    (g) => choices.includes(g) && groups[g].some((f) => available[f]),
  );
  const pending = collect && !result;
  return {
    data: selectedContext(available, enabled),
    enabled,
    choices,
    available,
    setupPaths: result?.setupPaths ?? [],
    bibPaths: result?.bibPaths ?? [],
    inspect: () => setInspected(true),
    waiting: pending && choices.some((g) => g !== 'nearby'),
    pending,
    errors: result?.errors ?? [],
    setChoices: (choices: ContextGroup[]) => setOverride({ destination, choices }),
  };
}

export function RequestContext({
  context,
  target,
  busy,
}: {
  context: ReturnType<typeof useRequestContext>;
  target: EditTarget;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const { choices, available, pending } = context;
  const summary =
    context.enabled.map((g) => groupNames[g]).join(', ') ||
    (target.source ? 'Selection only' : 'Prompt only');
  return (
    <details
      className="llm-context"
      onToggle={(event) => {
        setOpen(event.currentTarget.open);
        if (event.currentTarget.open) context.inspect();
      }}
    >
      <summary>Context · {context.waiting ? 'Loading setup…' : summary}</summary>
      {open && (
        <>
          {groupOrder.map((group) => {
            const fields = groups[group].filter((field) => available[field]);
            const loading = pending && group !== 'nearby';
            return (
              <div key={group}>
                <label>
                  <input
                    type="checkbox"
                    disabled={busy || (!fields.length && !loading)}
                    checked={choices.includes(group) && (!!fields.length || loading)}
                    onChange={(e) =>
                      context.setChoices(
                        e.target.checked
                          ? [...choices, group]
                          : choices.filter((item) => item !== group),
                      )
                    }
                  />
                  {groupNames[group]}
                </label>
                {group === 'setup' && context.setupPaths.length > 0 && (
                  <small> · {context.setupPaths.join(', ')}</small>
                )}
                {group === 'keys' && context.bibPaths.length > 0 && (
                  <small> · {context.bibPaths.join(', ')}</small>
                )}
              </div>
            );
          })}
          <div className="llm-context-preview">
            {target.source && (
              <>
                <small>Selected source · {target.path}</small>
                <pre>{target.source}</pre>
              </>
            )}
            {context.enabled.flatMap((group) =>
              groups[group]
                .filter((field) => available[field])
                .map((field) => (
                  <div key={field}>
                    <small>{fieldNames[field]}</small>
                    <pre>{available[field]}</pre>
                  </div>
                )),
            )}
          </div>
          {context.errors.length > 0 && (
            <p role="status">Unavailable sources · {context.errors.join(', ')}</p>
          )}
        </>
      )}
    </details>
  );
}
