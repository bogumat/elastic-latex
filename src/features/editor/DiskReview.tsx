import { useEffect, useState } from 'react';
import { Modal } from '../../shared/Modal';
import type { DiskComparison, Document, Documents } from './documents';

export default function DiskReview({
  documents,
  file,
  onResolve,
  onClose,
}: {
  documents: Documents;
  file: Document;
  onResolve: (comparison: DiskComparison, choice: 'editor' | 'disk') => Promise<void>;
  onClose: () => void;
}) {
  const [comparison, setComparison] = useState<DiskComparison>();
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    setComparison(undefined);
    setError('');
    void documents
      .compareDisk(file)
      .then((result) => {
        if (current) setComparison(result);
      })
      .catch((reason) => {
        if (current) setError(String(reason));
      });
    return () => {
      current = false;
    };
  }, [documents, file, attempt]);
  async function resolve(choice: 'editor' | 'disk') {
    if (!comparison || saving) return;
    setSaving(true);
    try {
      await onResolve(comparison, choice);
      onClose();
    } catch (reason) {
      setError(String(reason));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Modal
      title={`Compare ${file.path} with disk`}
      className="disk-review"
      onClose={() => {
        if (!saving) onClose();
      }}
    >
      {comparison && (
        <>
          <div className="disk-versions">
            <label>
              Editor version
              <textarea readOnly value={comparison.editorText} />
            </label>
            <label>
              Disk version
              <textarea readOnly value={comparison.disk.text} />
            </label>
          </div>
          <footer>
            <button disabled={saving || !!error} onClick={() => void resolve('disk')}>
              Use disk version in editor
            </button>
            <button disabled={saving || !!error} onClick={() => void resolve('editor')}>
              Save editor version to disk
            </button>
          </footer>
        </>
      )}
      {!comparison && !error && <p role="status">Reading file…</p>}
      {error && (
        <>
          <p role="alert">{error}</p>
          <button onClick={() => setAttempt((n) => n + 1)}>Refresh comparison</button>
        </>
      )}
    </Modal>
  );
}
