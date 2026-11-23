import type { Document } from './documents';

export function SaveIndicator({ file, building }: { file?: Document; building: boolean }) {
  const status = file?.status ?? 'saved';
  return (
    <span className={status === 'error' ? 'error' : ''} role="status" title={file?.error}>
      <span className={`status-dot ${status}`} />
      {status === 'error'
        ? `Save failed: ${file?.error}`
        : status === 'saving'
          ? 'Saving…'
          : status === 'unsaved'
            ? building
              ? 'Unsaved · saves after build'
              : 'Unsaved'
            : 'Saved'}
    </span>
  );
}
