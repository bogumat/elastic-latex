import { useEffect, useRef } from 'react';

export interface EditMenu {
  x: number;
  y: number;
  text: string;
  edit: () => void;
  review?: () => void;
}
export type OpenEditMenu = (menu: EditMenu) => void;

export function SelectionMenu({
  menu,
  close,
  onError,
}: {
  menu: EditMenu;
  close: () => void;
  onError: (message: string) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  useEffect(() => {
    host.current?.querySelector('button')?.focus({ preventScroll: true });
    const dismiss = (e: Event) => {
      if (!host.current?.contains(e.target as Node)) close();
    };
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
    };
    window.addEventListener('pointerdown', dismiss, true);
    window.addEventListener('keydown', escape);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('pointerdown', dismiss, true);
      window.removeEventListener('keydown', escape);
      window.removeEventListener('blur', close);
    };
  }, [close]);
  return (
    <div
      ref={host}
      className="file-context-menu"
      role="menu"
      aria-label="Selection actions"
      style={{
        left: Math.max(4, Math.min(menu.x, innerWidth - 228)),
        top: Math.max(4, Math.min(menu.y, innerHeight - (menu.review ? 120 : 90))),
      }}
    >
      <button
        role="menuitem"
        onClick={() => {
          close();
          menu.edit();
        }}
      >
        edit with LLM <kbd aria-hidden="true">⌘K</kbd>
      </button>
      {menu.review && (
        <button
          role="menuitem"
          onClick={() => {
            close();
            menu.review?.();
          }}
        >
          Review passage <kbd aria-hidden="true">⌥⌘K</kbd>
        </button>
      )}
      <button
        role="menuitem"
        onClick={() => {
          close();
          void navigator.clipboard.writeText(menu.text).catch((reason) => onError(String(reason)));
        }}
      >
        Copy
      </button>
    </div>
  );
}
