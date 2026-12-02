import { useCallback } from 'react';
import type { Backend, FileBatchResult, FileOperation } from '../shared/contracts/backend';
import type { Documents } from '../features/editor/documents';
import type { GitAction } from '../features/git/api';
import { literalChanges } from '../features/projects/replace';
import type { ProjectOperations } from './project-operations';

export function useProjectActions({
  api,
  documents,
  projectId,
  operations,
  onRelocate,
  onReload,
  onInvalidate,
}: {
  api: Backend;
  documents: Documents;
  projectId: string;
  operations: ProjectOperations;
  onRelocate: (path: string, target: string | null) => void;
  onReload: () => void;
  onInvalidate: () => void;
}) {
  const runFileBatch = useCallback(
    (actions: FileOperation[]): Promise<FileBatchResult> =>
      operations.run({ kind: 'files' }, async () => {
        await documents.saveAll();
        const completed: FileOperation[] = [];
        const errors: string[] = [];
        for (const operation of actions) {
          const { action, path, destination = '' } = operation;
          try {
            await api.fileAction(projectId, action, path, destination);
          } catch (reason) {
            errors.push(`${path}: ${String(reason)}`);
            continue;
          }
          completed.push(operation);
          if (action === 'move' || action === 'trash') {
            const target = action === 'trash' ? null : destination;
            documents.relocate(path, target);
            onRelocate(path, target);
          }
          if (action === 'move' || action === 'copy' || action === 'trash') onInvalidate();
        }
        return { completed, errors };
      }),
    [api, documents, projectId, operations, onRelocate, onInvalidate],
  );

  const replaceProject = useCallback(
    (paths: string[], query: string, replacement: string, sensitive: boolean) =>
      operations.run({ kind: 'files' }, async () => {
        const files = [];
        for (const path of paths) {
          files.push(await documents.open(path));
        }
        let count = 0;
        for (const file of files) {
          // Pending pastes can update an earlier buffer while another file is opening.
          const changes = literalChanges(file.state.doc, query, replacement, sensitive);
          if (!changes.length) continue;
          count += changes.length;
          documents.edit(file, { changes, userEvent: 'input.replace.all' });
        }
        await documents.saveAll();
        return count;
      }),
    [documents, operations],
  );

  // Also used inside a pull's existing operation lease; never nest leases.
  const reloadBuffers = useCallback(async () => {
    try {
      await documents.reloadSaved((paths) => api.reloadFiles(projectId, paths));
      onReload();
      onInvalidate();
      operations.requireReload(false);
    } catch (reason) {
      operations.requireReload(true);
      throw reason;
    }
  }, [api, documents, projectId, operations, onReload, onInvalidate]);

  const refreshBuffers = useCallback(
    () => operations.run({ kind: 'reload' }, reloadBuffers),
    [operations, reloadBuffers],
  );

  const runGit = useCallback(
    (action: GitAction, remote: string, message: string) =>
      operations.run({ kind: 'git', action }, async () => {
        await documents.saveAll();
        const { git } = await import('../features/git/api');
        try {
          return await git.action(projectId, action, remote, message);
        } finally {
          // Failed/cancelled pulls can still change disk contents.
          if (action === 'pull') await reloadBuffers();
        }
      }),
    [documents, projectId, operations, reloadBuffers],
  );

  return { runFileBatch, replaceProject, refreshBuffers, runGit };
}
