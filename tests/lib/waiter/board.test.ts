/** Pure waiter board helpers (Phase 4A): table state priority, zones, timers, notifications, coursing. */
import { describe, expect, it } from "vitest";
import {
  ALL_ZONES,
  createNotificationTracker,
  elapsedMinutes,
  filterTablesByZone,
  freeTables,
  groupByCourse,
  heldCourses,
  notificationCounts,
  notificationKeys,
  splitMinutes,
  tableState,
  zonesOf,
} from "@/lib/waiter/board";
import { hu } from "@/lib/i18n/hu";
import type { WaiterSessionSummary, WaiterTable, WorkspaceItem } from "@/lib/waiter/types";

function session(patch: Partial<WaiterSessionSummary> = {}): WaiterSessionSummary {
  return {
    id: "s",
    status: "open",
    qrOrderingEnabled: false,
    openedAt: "2026-12-14T10:00:00Z",
    totalHuf: 0,
    pendingOrders: 0,
    readyItems: 0,
    openCalls: 0,
    ...patch,
  };
}

function table(id: string, zone: string | null, withSession = false): WaiterTable {
  return { id, number: 1, label: id, zone, capacity: 4, session: withSession ? session() : null };
}

function item(patch: Partial<WorkspaceItem>): WorkspaceItem {
  return {
    id: "i",
    orderId: "o",
    ticketNo: 1,
    orderStatus: "active",
    nameHu: "X",
    quantity: 1,
    cancelledQuantity: 0,
    lineTotalHuf: 100,
    openHuf: 100,
    unitPriceHuf: 100,
    modifiers: [],
    note: null,
    course: "main",
    courseStatus: "held",
    itemStatus: "queued",
    version: 1,
    ...patch,
  };
}

describe("tableState", () => {
  it("free without a session", () => {
    expect(tableState(null)).toBe("free");
  });

  it("follows the priority call > pending > ready > paying > open", () => {
    expect(tableState(session())).toBe("open");
    expect(tableState(session({ status: "paying" }))).toBe("paying");
    expect(tableState(session({ status: "paying", readyItems: 1 }))).toBe("ready");
    expect(tableState(session({ readyItems: 2, pendingOrders: 1 }))).toBe("pending");
    expect(tableState(session({ readyItems: 2, pendingOrders: 1, openCalls: 1 }))).toBe("call");
  });

  it("every state has a Hungarian label", () => {
    for (const state of ["free", "open", "paying", "ready", "pending", "call"] as const) {
      expect(hu.waiter.state[state].length).toBeGreaterThan(0);
    }
  });
});

describe("zones", () => {
  const tables = [table("a", "Belső tér"), table("b", "Terasz"), table("c", "Belső tér"), table("d", null)];

  it("lists distinct zones in order", () => {
    expect(zonesOf(tables)).toEqual(["Belső tér", "Terasz"]);
  });

  it("filters by zone; 'Összes' keeps everything", () => {
    expect(filterTablesByZone(tables, "Terasz").map((t) => t.id)).toEqual(["b"]);
    expect(filterTablesByZone(tables, ALL_ZONES).map((t) => t.id)).toEqual(["a", "b", "c", "d"]);
  });

  it("freeTables excludes occupied tables and the current one", () => {
    const list = [table("a", null), table("b", null, true), table("c", null)];
    expect(freeTables(list, "a").map((t) => t.id)).toEqual(["c"]);
  });
});

describe("elapsed time", () => {
  const start = "2026-12-14T10:00:00Z";
  it("whole minutes, never negative", () => {
    expect(elapsedMinutes(start, Date.parse(start) + 59_999)).toBe(0);
    expect(elapsedMinutes(start, Date.parse(start) + 125 * 60_000)).toBe(125);
    expect(elapsedMinutes(start, Date.parse(start) - 10_000)).toBe(0);
    expect(elapsedMinutes("garbage", Date.now())).toBe(0);
  });

  it("splits and labels", () => {
    expect(splitMinutes(125)).toEqual({ hours: 2, minutes: 5 });
    expect(hu.waiter.grid.duration(0, 42)).toBe("42 perc");
    expect(hu.waiter.grid.duration(2, 5)).toBe("2 ó 05 p");
  });
});

describe("notifications", () => {
  const board = {
    calls: [{ id: "c1", tableSessionId: "s", tableLabel: "A", reason: "bill" as const, createdAt: "x" }],
    pending: [],
    ready: [
      { itemId: "r1", tableSessionId: "s", tableLabel: "A", nameHu: "X", quantity: 1, station: "bar" as const, readyAt: "x", version: 1 },
    ],
  };

  it("counts", () => {
    expect(notificationCounts(board)).toEqual({ calls: 1, pending: 0, ready: 1, total: 2 });
  });

  it("the tracker never reports on the first snapshot, then only new keys", () => {
    const tracker = createNotificationTracker();
    expect(tracker.next(notificationKeys(board))).toEqual([]);
    expect(tracker.next(notificationKeys(board))).toEqual([]);
    expect(tracker.next([...notificationKeys(board), "pending:o9"])).toEqual(["pending:o9"]);
  });
});

describe("coursing in the workspace", () => {
  it("groups by course in serving order", () => {
    const groups = groupByCourse([item({ id: "1", course: "dessert" }), item({ id: "2", course: "drink" }), item({ id: "3", course: "main" })]);
    expect(groups.map((group) => group.course)).toEqual(["drink", "main", "dessert"]);
  });

  it("offers a fire button only for held items of active orders", () => {
    expect(heldCourses([item({ course: "main" })])).toEqual(["main"]);
    expect(heldCourses([item({ course: "main", orderStatus: "pending_approval" })])).toEqual([]);
    expect(heldCourses([item({ course: "main", itemStatus: "cancelled" })])).toEqual([]);
    expect(heldCourses([item({ course: "dessert" }), item({ course: "main", courseStatus: "fired" })])).toEqual(["dessert"]);
  });
});
