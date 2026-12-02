import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Backend, BuildResult, Toolchain } from '../shared/contracts/backend';
import type { Documents } from '../features/editor/documents';
import type { Artifact } from '../features/preview/usePdfDocument';
import type { ProjectOperations } from './project-operations';

export function useBuild({
  api,
  documents,
  projectId,
  root,
  toolchain,
  operations,
  onError,
}: {
  api: Backend;
  documents: Documents;
  projectId: string;
  root: string;
  toolchain?: Toolchain;
  operations: ProjectOperations;
  onError: (message: string) => void;
}) {
  const [result, setResult] = useState<BuildResult>();
  const [artifact, setArtifact] = useState<Artifact>();
  const [builtRevision, setBuiltRevision] = useState('');
  const [log, setLog] = useState('');
  const [panel, setPanel] = useState<'problems' | 'log' | null>(null);
  const pending = useRef(false);
  const operationState = useSyncExternalStore(operations.subscribe, operations.snapshot);

  const invalidate = useCallback(() => {
    setArtifact(undefined);
    setResult(undefined);
    setBuiltRevision('');
  }, []);

  const compile = useCallback(async () => {
    const { active, reloadRequired } = operations.snapshot();
    if (reloadRequired) {
      onError('Reload files before saving and compiling. Your edits remain in the editor.');
      return;
    }
    if (active) {
      if (active.kind !== 'leave') pending.current = true;
      return;
    }
    setLog('');
    onError('');
    try {
      await operations.run({ kind: 'build' }, async () => {
        await documents.saveAll();
        if (!root) {
          onError('Changes saved. Select a root document to compile.');
          return;
        }
        if (!toolchain?.available) {
          onError(`Changes saved. ${toolchain?.message ?? 'TeX tools are still being checked.'}`);
          return;
        }
        const revision = `${root}:${documents.revisions()}`;
        // Fetch PDF tools while TeX is busy, never on the editor startup path.
        void import('../features/preview/Preview').catch(() => {});
        const next = await api.compile(projectId, root, (chunk) =>
          setLog((previous) => (previous + chunk).slice(-64 * 1024)),
        );
        setResult(next);
        setLog(next.log);
        if (next.status === 'succeeded') {
          setArtifact({ projectId, buildId: next.buildId });
          setBuiltRevision(revision);
        } else if (next.status === 'failed') setPanel(next.diagnostics.length ? 'problems' : 'log');
      });
    } catch (reason) {
      setResult(undefined);
      onError(String(reason));
    }
  }, [api, documents, projectId, root, toolchain, operations, onError]);

  useEffect(() => {
    if (!operationState.active && pending.current) {
      pending.current = false;
      void compile();
    }
  }, [operationState, compile]);

  return { result, artifact, builtRevision, log, panel, setPanel, compile, invalidate };
}
