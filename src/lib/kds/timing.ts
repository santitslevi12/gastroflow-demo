import type { KdsItem } from "@/lib/kds/types";

/**
 * KDS timers (pure). Elapsed time runs from `fired_at` on the server clock:
 * `offsetMs = serverNow - clientNow` at snapshot time corrects device clock
 * skew. Ready items freeze at `ready_at`.
 */

export type Urgency = "ok" | "warn" | "late";

export function elapsedMs(
  item: Pick<KdsItem, "firedAt" | "readyAt" | "itemStatus">,
  clientNow: number,
  offsetMs: number,
): number {
  if (!item.firedAt) return 0;
  const start = Date.parse(item.firedAt);
  if (Number.isNaN(start)) return 0;
  const frozen = item.itemStatus === "ready" && item.readyAt ? Date.parse(item.readyAt) : Number.NaN;
  const end = Number.isNaN(frozen) ? clientNow + offsetMs : frozen;
  return Math.max(0, end - start);
}

/** `mm:ss` below one hour, `h:mm:ss` from one hour. */
export function formatElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const ss = String(seconds).padStart(2, "0");
  if (hours > 0) return `${hours}:${String(minutes).padStart(2, "0")}:${ss}`;
  return `${String(minutes).padStart(2, "0")}:${ss}`;
}

/** Green below warn, amber from warn up to late, red from late (CLAUDE.md §8). */
export function urgencyOf(ms: number, warnMinutes: number, lateMinutes: number): Urgency {
  if (ms >= lateMinutes * 60_000) return "late";
  if (ms >= warnMinutes * 60_000) return "warn";
  return "ok";
}

/** `HH:MM:SS` clock in the device's local time (the tablet sits in the venue). */
export function formatClock(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

export function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("hu-HU", { hour: "2-digit", minute: "2-digit" });
}
