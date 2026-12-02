import { useMemo } from 'react';
import { diffWordsWithSpace } from 'diff';

export function ProposalDiff({ original, proposed }: { original: string; proposed: string }) {
  const diff = useMemo(
    () => diffWordsWithSpace(original, proposed, { timeout: 60 }),
    [original, proposed],
  );
  return (
    <div className="llm-diff" role="group" aria-label="Proposed changes">
      <pre className="llm-before" aria-label="Original">
        <span aria-hidden="true">−</span>
        <span>
          {diff
            ? diff
                .filter((part) => !part.added)
                .map((part, i) => (part.removed ? <del key={i}>{part.value}</del> : part.value))
            : original}
        </span>
      </pre>
      <pre className="llm-after" aria-label="Proposed">
        <span aria-hidden="true">+</span>
        <span>
          {diff
            ? diff
                .filter((part) => !part.removed)
                .map((part, i) => (part.added ? <ins key={i}>{part.value}</ins> : part.value))
            : proposed}
        </span>
      </pre>
    </div>
  );
}
