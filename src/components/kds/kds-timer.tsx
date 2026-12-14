"use client";

import { cn } from "cn";
import { hu } from "@/lib/i18n/hu";
import { elapsedMs, formatElapsed, urgencyOf, type Urgency } from "@/lib/kds/timing";
import type { KdsItem } from "@/lib/kds/types";

/** Thresholds + clock offset, passed down from the board. */
export interface KdsClock {
  now: number;
  offsetMs: number;
  warnMinutes: number;
  lateMinutes: number;
}

export function itemUrgency(item: KdsItem, clock: KdsClock): { ms: number; urgency: Urgency } {
  const ms = clock.now === 0 ? 0 : elapsedMs(item, clock.now, clock.offsetMs);
  return { ms, urgency: urgencyOf(ms, clock.warnMinutes, clock.lateMinutes) };
}

/** 5 px solid top status bar (green < warn, amber warn–late, red ≥ late). */
export function UrgencyBar({ urgency }: { urgency: Urgency }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "h-[5px] w-full shrink-0",
        urgency === "ok" && "bg-success",
        urgency === "warn" && "bg-warning",
        urgency === "late" && "bg-danger",
      )}
    />
  );
}

/** Elapsed mm:ss since fired_at (frozen at ready_at), mono + tabular. */
export function Elapsed({ ms, urgency, pending }: { ms: number; urgency: Urgency; pending: boolean }) {
  return (
    <span
      className={cn(
        "font-mono text-lg font-semibold tabular-nums",
        urgency === "warn" && "text-warning",
        urgency === "late" && "text-danger",
      )}
    >
      <span className="sr-only">
        {hu.kds.elapsed}, {hu.kds.urgency[urgency]}:{" "}
      </span>
      {pending ? "--:--" : formatElapsed(ms)}
    </span>
  );
}
