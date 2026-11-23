import { useEffect, useRef } from 'react';

export function Divider() {
  const frame = useRef(0);
  const position = useRef(50);
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  function update(element: HTMLElement, clientX: number) {
    const parent = element.parentElement!;
    const bounds = parent.getBoundingClientRect();
    position.current = Math.min(75, Math.max(25, ((clientX - bounds.left) / bounds.width) * 100));
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      parent.style.setProperty('--split', `${position.current}%`);
      element.setAttribute('aria-valuenow', String(Math.round(position.current)));
    });
  }
  return (
    <div
      className="divider"
      role="separator"
      aria-label="Source and PDF divider"
      aria-orientation="vertical"
      aria-valuemin={25}
      aria-valuemax={75}
      aria-valuenow={50}
      tabIndex={0}
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId))
          update(event.currentTarget, event.clientX);
      }}
      onPointerUp={(event) => event.currentTarget.releasePointerCapture(event.pointerId)}
      onKeyDown={(event) => {
        if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
        event.preventDefault();
        const bounds = event.currentTarget.parentElement!.getBoundingClientRect();
        update(
          event.currentTarget,
          bounds.left +
            (bounds.width * (position.current + (event.key === 'ArrowLeft' ? -2 : 2))) / 100,
        );
      }}
    />
  );
}
