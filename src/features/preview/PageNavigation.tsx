import { useState } from 'react';

export function PageNavigation({
  page,
  total,
  goToPage,
}: {
  page: number;
  total: number;
  goToPage: (page: number) => void;
}) {
  const [draft, setDraft] = useState<string>();
  return (
    <form
      className="toolbar-group"
      onSubmit={(event) => {
        event.preventDefault();
        const next = Number(draft ?? page);
        if (Number.isInteger(next) && next >= 1 && next <= total) goToPage(next);
        setDraft(undefined);
      }}
    >
      <button
        type="button"
        disabled={page <= 1}
        onClick={() => goToPage(page - 1)}
        aria-label="Previous page"
      >
        ‹
      </button>
      <input
        aria-label="PDF page number"
        type="text"
        inputMode="numeric"
        disabled={!total}
        value={draft ?? page}
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => setDraft(undefined)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            setDraft(undefined);
            event.currentTarget.blur();
          }
        }}
      />
      <span>/ {total || '—'}</span>
      <button
        type="button"
        disabled={page >= total}
        onClick={() => goToPage(page + 1)}
        aria-label="Next page"
      >
        ›
      </button>
    </form>
  );
}
