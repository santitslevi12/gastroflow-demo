import type { RealtimeStatus } from "@/lib/supabase/realtime-client";

/**
 * Client hook for live refetch (CLAUDE.md §3.3).
 *
 * Typed stub until the realtime phase: debounced (≥ 300 ms) refetch on ping,
 * full refetch on (re)subscribe / visibilitychange / online, 15 s polling.
 */
export interface LiveSyncState {
  status: RealtimeStatus;
}

export function useLiveSync(topic: string, refetch: () => void | Promise<void>): LiveSyncState {
  void topic;
  void refetch;
  throw new Error("useLiveSync is not implemented yet (realtime phase).");
}
