/**
 * Debounced, non-overlapping refetch scheduler (CLAUDE.md §3.3), framework-free
 * so it can be unit-tested with fake timers.
 *
 * - `request()` (re)starts a debounce timer (≥ 300 ms); bursts of pings collapse
 *   into one refetch.
 * - Never runs two refetches at once: a request that arrives while one is in
 *   flight schedules exactly one follow-up after it settles.
 * - Refetch errors are swallowed (the next ping/poll retries).
 */
export interface RefetchScheduler {
  request(): void;
  dispose(): void;
}

export const MIN_DEBOUNCE_MS = 300;

export function createRefetchScheduler(
  refetch: () => void | Promise<void>,
  debounceMs: number = MIN_DEBOUNCE_MS,
): RefetchScheduler {
  const delay = Math.max(MIN_DEBOUNCE_MS, debounceMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let pending = false;
  let disposed = false;

  async function run(): Promise<void> {
    timer = undefined;
    if (disposed) return;
    if (running) {
      pending = true;
      return;
    }
    running = true;
    try {
      await refetch();
    } catch {
      // Untrusted ping / transient network: the next ping or poll retries.
    } finally {
      running = false;
      if (pending && !disposed) {
        pending = false;
        request();
      }
    }
  }

  function request(): void {
    if (disposed) return;
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(() => void run(), delay);
  }

  return {
    request,
    dispose() {
      disposed = true;
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
  };
}
