import type { Documents } from '../features/editor/documents';
import type { GitAction } from '../features/git/api';

export type ProjectOperation =
  | { kind: 'build' }
  | { kind: 'files' }
  | { kind: 'git'; action: GitAction }
  | { kind: 'reload' }
  | { kind: 'leave' };

export interface WorkspaceControl {
  save: () => Promise<void>;
  busy: () => boolean;
  leave: (action: () => Promise<void>) => Promise<void>;
}

interface OperationState {
  active: ProjectOperation | null;
  reloadRequired: boolean;
}

// One owner for the disk-operation lease and its autosave barrier. A failed
// post-pull reload keeps the barrier held until a successful explicit retry.
export class ProjectOperations {
  private state: OperationState = { active: null, reloadRequired: false };
  private listeners = new Set<() => void>();

  constructor(private documents: Pick<Documents, 'holdAutosave'>) {}

  snapshot = () => this.state;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private update(state: OperationState) {
    this.state = state;
    this.documents.holdAutosave(!!state.active || state.reloadRequired);
    this.listeners.forEach((listener) => listener());
  }

  requireReload(required: boolean) {
    this.update({ ...this.state, reloadRequired: required });
  }

  async run<T>(operation: ProjectOperation, work: () => Promise<T>): Promise<T> {
    if (this.state.active) throw new Error('Finish the active operation before continuing.');
    if (this.state.reloadRequired && operation.kind !== 'reload')
      throw new Error('Reload files before continuing. Your edits remain in the editor.');
    this.update({ ...this.state, active: operation });
    try {
      return await work();
    } finally {
      this.update({ ...this.state, active: null });
    }
  }
}
