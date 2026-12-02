import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';

// The native request can finish after cancellation. Only its caller's current
// request may publish an answer, error, or busy state.
export function useModelRequest() {
  const pending = useRef<string>(undefined);
  const [busy, setBusy] = useState(false);
  const cancel = useCallback(() => {
    const requestId = pending.current;
    pending.current = undefined;
    if (requestId) void invoke('cancel_llm_edit', { requestId }).catch(() => {});
  }, []);
  useLayoutEffect(() => cancel, [cancel]);
  const stop = useCallback(() => {
    cancel();
    setBusy(false);
  }, [cancel]);
  async function run<T>(
    request: (id: string) => Promise<T>,
    receive: (value: T) => void,
    onError: (message: string) => void,
  ) {
    if (pending.current) return;
    const id = crypto.randomUUID();
    pending.current = id;
    setBusy(true);
    try {
      const value = await request(id);
      if (pending.current === id) receive(value);
    } catch (reason) {
      if (pending.current === id) onError(String(reason));
    } finally {
      if (pending.current === id) {
        pending.current = undefined;
        setBusy(false);
      }
    }
  }
  return { busy, run, stop };
}
