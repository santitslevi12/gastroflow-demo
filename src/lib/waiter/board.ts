import type { Course } from "@/lib/guest/types";
import type {
  WaiterBoard,
  WaiterSessionSummary,
  WaiterTable,
  WaiterTableState,
  WorkspaceItem,
} from "@/lib/waiter/types";

/**
 * Pure helpers for the waiter board (client and server). One state badge per
 * table tile, by priority: Hívás > Jóváhagyásra vár > Kész tétel >
 * Fizetés folyamatban > Nyitott > Szabad.
 */

export function tableState(session: WaiterSessionSummary | null): WaiterTableState {
  if (!session) return "free";
  if (session.openCalls > 0) return "call";
  if (session.pendingOrders > 0) return "pending";
  if (session.readyItems > 0) return "ready";
  if (session.status === "paying") return "paying";
  return "open";
}

export const ALL_ZONES = "__all__";

export function filterTablesByZone(tables: readonly WaiterTable[], zone: string): WaiterTable[] {
  if (zone === ALL_ZONES) return [...tables];
  return tables.filter((table) => table.zone === zone);
}

/** Distinct zones in first-seen order (tables arrive sorted by number). */
export function zonesOf(tables: readonly { zone: string | null }[]): string[] {
  const seen: string[] = [];
  for (const table of tables) {
    if (table.zone && !seen.includes(table.zone)) seen.push(table.zone);
  }
  return seen;
}

/** Whole minutes elapsed since `since` (never negative). */
export function elapsedMinutes(since: string, now: number): number {
  const start = Date.parse(since);
  if (!Number.isFinite(start) || now <= start) return 0;
  return Math.floor((now - start) / 60_000);
}

/** Splits whole minutes into hours and remaining minutes (labels live in i18n). */
export function splitMinutes(minutes: number): { hours: number; minutes: number } {
  const whole = Math.max(0, Math.floor(minutes));
  return { hours: Math.floor(whole / 60), minutes: whole % 60 };
}

export interface NotificationCounts {
  calls: number;
  pending: number;
  ready: number;
  total: number;
}

export function notificationCounts(board: Pick<WaiterBoard, "calls" | "pending" | "ready">): NotificationCounts {
  const calls = board.calls.length;
  const pending = board.pending.length;
  const ready = board.ready.length;
  return { calls, pending, ready, total: calls + pending + ready };
}

/** Ids of every notification, prefixed by kind, for chime detection. */
export function notificationKeys(board: Pick<WaiterBoard, "calls" | "pending" | "ready">): string[] {
  return [
    ...board.calls.map((call) => `call:${call.id}`),
    ...board.pending.map((order) => `pending:${order.orderId}`),
    ...board.ready.map((item) => `ready:${item.itemId}`),
  ];
}

/**
 * Remembers which notifications were already seen. The first call only seeds
 * the set, so opening the page never chimes.
 */
export function createNotificationTracker(): { next(keys: readonly string[]): string[] } {
  let seeded = false;
  const known = new Set<string>();
  return {
    next(keys) {
      const fresh = keys.filter((key) => !known.has(key));
      for (const key of fresh) known.add(key);
      const result = seeded ? fresh : [];
      seeded = true;
      return result;
    },
  };
}

export const COURSE_ORDER: readonly Course[] = ["drink", "starter", "main", "dessert"];

/** Workspace items grouped by course in serving order; empty courses omitted. */
export function groupByCourse(items: readonly WorkspaceItem[]): { course: Course; items: WorkspaceItem[] }[] {
  return COURSE_ORDER.map((course) => ({ course, items: items.filter((item) => item.course === course) })).filter(
    (group) => group.items.length > 0,
  );
}

/** Held courses the waiter can fire for this session (active orders only). */
export function heldCourses(items: readonly WorkspaceItem[]): ("main" | "dessert")[] {
  const result: ("main" | "dessert")[] = [];
  for (const course of ["main", "dessert"] as const) {
    if (
      items.some(
        (item) =>
          item.course === course &&
          item.courseStatus === "held" &&
          item.itemStatus !== "cancelled" &&
          item.orderStatus === "active",
      )
    ) {
      result.push(course);
    }
  }
  return result;
}

/** Free (no live session) tables other than `exceptTableId`, for "Átültetés". */
export function freeTables(tables: readonly WaiterTable[], exceptTableId: string): WaiterTable[] {
  return tables.filter((table) => table.session === null && table.id !== exceptTableId);
}
