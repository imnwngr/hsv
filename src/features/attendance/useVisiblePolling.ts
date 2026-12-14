import { useEffect, useEffectEvent } from "react";

// Only one visible read in flight per scope. A null interval stops the timer
// until visibility, connectivity or scope changes. Never retry a mutation here.
export function useVisiblePolling(
  enabled: boolean,
  scope: string,
  read: (signal: AbortSignal) => Promise<number | null>,
  failed: (cause: unknown) => boolean,
  suspend?: () => void,
) {
  const run = useEffectEvent(read);
  const onError = useEffectEvent(failed);
  const onSuspend = useEffectEvent(() => suspend?.());

  useEffect(() => {
    if (!enabled) return;
    let request: AbortController | null = null;
    let timer = 0;
    let backoff = 2000;
    const cancel = () => {
      clearTimeout(timer);
      request?.abort();
      request = null;
    };
    const readVisible = async () => {
      cancel();
      if (document.hidden || !navigator.onLine) {
        onSuspend();
        return;
      }
      const controller = new AbortController();
      request = controller;
      const { signal } = controller;
      try {
        const next = await run(signal);
        if (signal.aborted) return;
        backoff = 2000;
        if (next !== null) timer = window.setTimeout(readVisible, next);
      } catch (cause) {
        if (signal.aborted || !onError(cause)) return;
        timer = window.setTimeout(readVisible, backoff);
        backoff = Math.min(30_000, backoff * 2);
      }
    };
    void readVisible();
    document.addEventListener("visibilitychange", readVisible);
    window.addEventListener("online", readVisible);
    window.addEventListener("offline", readVisible);
    return () => {
      cancel();
      document.removeEventListener("visibilitychange", readVisible);
      window.removeEventListener("online", readVisible);
      window.removeEventListener("offline", readVisible);
    };
  }, [enabled, scope]);
}
