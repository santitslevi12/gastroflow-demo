/**
 * Waiter services and Server Actions (Phase 4A; CLAUDE.md §3.3, §3.4, §3.6):
 * the board / workspace snapshot, pings after each committed action, the
 * waiter order (idempotent, always active), "Felszolgálva" with undo, and the
 * action guards (role, cross-tenant slug, strict input, ids from the session).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));

let currentToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gf_staff" && currentToken ? { name, value: currentToken } : undefined),
  }),
}));

import {
  approveOrderAction,
  fireCourseAction,
  openTableAction,
  submitWaiterOrderAction,
} from "@/lib/actions/waiter";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { authenticateStaff, createStaffSession } from "@/lib/auth/session";
import { generateSessionPin } from "@/lib/auth/session-pin";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, sessionTopic, staffTopic } from "@/lib/realtime/topics";
import {
  approveOrder,
  closeTable,
  fireCourse,
  getPopularItemIds,
  getWaiterBoard,
  getWaiterSnapshot,
  getWaiterWorkspace,
  openTable,
  rejectOrder,
  resolveServiceCall,
  setQrOrdering,
  setServed,
  submitWaiterOrder,
  transferTable,
} from "@/lib/services/waiter";
import { connectDb, secretClient } from "../../helpers/supabase";
import { createTestMenu, insertGuestSession, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
const client = secretClient();
const emitMock = vi.mocked(emitSync);

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], waiter: ["waiter", "5823"], cook: ["kitchen", "7391"], barista: ["bar", "8264"] },
    tables: 40,
  });
  other = await createTestTenant(sql, { staff: { waiter: ["waiter", "5823"] }, tables: 2 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  await sql`update public.tables set zone = 'Terasz' where restaurant_id = ${tenant.restaurantId} and number > 30`;
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

beforeEach(() => {
  emitMock.mockClear();
  currentToken = undefined;
});

const actor = () => ({ restaurantId: tenant.restaurantId, staffId: tenant.staff.waiter.id });
const nextTable = () => tenant.tables[tableIndex++];
const topicsOfLastPing = () => [...(emitMock.mock.calls.at(-1)?.[0] ?? [])].sort();

async function guestOrder(sessionId: string, lines: [string, number][]): Promise<string> {
  const guestSessionId = await insertGuestSession(sql, tenant.restaurantId, sessionId);
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: sessionId,
    p_source: "guest",
    p_staff_id: null,
    p_guest_session_id: guestSessionId,
    p_idempotency_key: randomUUID(),
    p_items: lines.map(([id, quantity]) => ({ menu_item_id: id, quantity, option_ids: [] })),
  });
  if (error) throw new Error(error.message);
  return (data as { order_id: string }).order_id;
}

function waiterOrderInput(lines: [string, number][], key = randomUUID()) {
  return {
    idempotencyKey: key,
    lines: lines.map(([menuItemId, quantity]) => ({ menuItemId, quantity, optionIds: [], note: null })),
    mainAfterStarter: true,
    dessertNow: false,
  };
}

describe("generateSessionPin", () => {
  it("returns 4 digits and redraws trivial PINs", () => {
    const draws = [0, 1234, 7777, 42];
    const pin = generateSessionPin(() => draws.shift()!);
    expect(pin).toBe("0042");
    for (let i = 0; i < 50; i++) expect(generateSessionPin()).toMatch(/^[0-9]{4}$/);
  });
});

describe("getWaiterBoard / getWaiterWorkspace", () => {
  it("derives table states, totals, notifications and never exposes the PIN on the board", async () => {
    const free = nextTable();
    const pendingTable = nextTable();
    const readyTable = nextTable();
    const callTable = nextTable();

    const pendingSession = await openTestSession(sql, tenant.restaurantId, pendingTable.id, { qr: true, pin: "6158" });
    await guestOrder(pendingSession, [[menu.items.soup, 2], [menu.items.lemonade, 1]]);

    const readySession = await openTestSession(sql, tenant.restaurantId, readyTable.id);
    const readyOrder = await submitWaiterOrder({ ...actor(), tableSessionId: readySession, order: waiterOrderInput([[menu.items.lemonade, 3]]) });
    expect(readyOrder.ok).toBe(true);
    await sql`update public.order_items set item_status = 'ready', ready_at = now() where table_session_id = ${readySession}`;

    const callSession = await openTestSession(sql, tenant.restaurantId, callTable.id);
    await sql`
      insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
      values (${tenant.restaurantId}, ${callTable.id}, ${callSession}, 'bill')
    `;

    const board = await getWaiterBoard(tenant.restaurantId);
    const byId = new Map(board.tables.map((table) => [table.id, table]));
    expect(byId.get(free.id)!.session).toBeNull();
    expect(byId.get(pendingTable.id)!.session).toMatchObject({ pendingOrders: 1, totalHuf: 5000, qrOrderingEnabled: true });
    expect(byId.get(readyTable.id)!.session).toMatchObject({ readyItems: 1, totalHuf: 3000 });
    expect(byId.get(callTable.id)!.session).toMatchObject({ openCalls: 1 });
    expect(board.zones).toEqual(["Terasz"]);

    const pending = board.pending.find((note) => note.tableSessionId === pendingSession)!;
    // Lines of one order share created_at, so their order is not significant.
    expect([...pending.lines].sort((a, b) => a.nameHu.localeCompare(b.nameHu, "hu"))).toEqual([
      { nameHu: "Leves", quantity: 2 },
      { nameHu: "Limonádé", quantity: 1 },
    ]);
    expect(pending.totalHuf).toBe(5000);
    expect(board.ready.find((note) => note.tableSessionId === readySession)).toMatchObject({ nameHu: "Limonádé", quantity: 3, station: "bar" });
    expect(board.calls.find((note) => note.tableSessionId === callSession)).toMatchObject({ reason: "bill", tableLabel: `Asztal ${callTable.number}` });
    expect(JSON.stringify(board)).not.toContain("6158");
  });

  it("workspace: PIN only in pin_required mode, held courses, rejected orders hidden, closed → null", async () => {
    const table = nextTable();
    const session = await openTestSession(sql, tenant.restaurantId, table.id, { pin: "7305" });
    await submitWaiterOrder({
      ...actor(),
      tableSessionId: session,
      order: waiterOrderInput([[menu.items.soup, 1], [menu.items.steak, 1], [menu.items.cake, 2]]),
    });

    const approval = await getWaiterWorkspace(tenant.restaurantId, session, "waiter_approval");
    expect(approval!.sessionPin).toBeNull();
    expect(approval!.heldCourses).toEqual(["main", "dessert"]);
    expect(approval!.hasPendingStarter).toBe(true);
    expect(approval!.totalHuf).toBe(2000 + 5000 + 3000);

    const pinMode = await getWaiterWorkspace(tenant.restaurantId, session, "pin_required");
    expect(pinMode!.sessionPin).toBe("7305");

    expect(await getWaiterWorkspace(other.restaurantId, session, "pin_required")).toBeNull();
    await closeTable({ ...actor(), tableSessionId: session }); // refused: open balance
    await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${session}`;
    expect(await getWaiterWorkspace(tenant.restaurantId, session, "waiter_approval")).toBeNull();
  });

  it("snapshot carries availability and the restaurant's ordering mode", async () => {
    const snapshot = await getWaiterSnapshot(tenant.restaurantId, null);
    expect(snapshot.workspace).toBeNull();
    expect(snapshot.availability.unavailableItemIds).toContain(menu.items.soldOut);
    expect(snapshot.board.orderingMode).toBe("waiter_approval");
  });

  it("popular items are ranked by ordered quantity", async () => {
    const ids = await getPopularItemIds(tenant.restaurantId);
    expect(ids.length).toBeGreaterThan(0);
    expect(ids.length).toBeLessThanOrEqual(8);
    expect(ids[0]).toBe(menu.items.lemonade);
  });
});

describe("actions ping after commit", () => {
  it("open (once), QR toggle, approve (KDS), reject (no KDS), fire course (KDS), transfer, resolve, close", async () => {
    const table = nextTable();
    const opened = await openTable({ ...actor(), tableId: table.id, qrOrderingEnabled: true });
    expect(opened).toMatchObject({ ok: true, created: true });
    if (!opened.ok) return;
    const session = opened.tableSessionId;
    const base = [sessionTopic(tenant.restaurantId, session), staffTopic(tenant.restaurantId)].sort();
    expect(topicsOfLastPing()).toEqual(base);

    emitMock.mockClear();
    expect(await openTable({ ...actor(), tableId: table.id, qrOrderingEnabled: false })).toMatchObject({ ok: true, created: false });
    expect(emitMock).not.toHaveBeenCalled();

    expect(await setQrOrdering({ ...actor(), tableSessionId: session, enabled: true })).toEqual({ ok: true, enabled: true });
    expect(emitMock).not.toHaveBeenCalled();

    const toApprove = await guestOrder(session, [[menu.items.soup, 1], [menu.items.lemonade, 1]]);
    expect(await approveOrder({ ...actor(), orderId: toApprove })).toMatchObject({ ok: true });
    expect(topicsOfLastPing()).toEqual(
      [...base, kdsTopic(tenant.restaurantId, "bar"), kdsTopic(tenant.restaurantId, "kitchen")].sort(),
    );

    const toReject = await guestOrder(session, [[menu.items.soup, 1]]);
    expect(await rejectOrder({ ...actor(), orderId: toReject, reason: "duplicate" })).toMatchObject({ ok: true });
    expect(topicsOfLastPing()).toEqual(base);
    expect(await rejectOrder({ ...actor(), orderId: toReject, reason: "duplicate" })).toEqual({ ok: false, code: "order_not_pending" });

    await submitWaiterOrder({ ...actor(), tableSessionId: session, order: waiterOrderInput([[menu.items.cake, 1]]) });
    expect(await fireCourse({ ...actor(), tableSessionId: session, course: "dessert" })).toEqual({ ok: true, firedCount: 1 });
    expect(topicsOfLastPing()).toEqual([...base, kdsTopic(tenant.restaurantId, "kitchen")].sort());
    expect(await fireCourse({ ...actor(), tableSessionId: session, course: "dessert" })).toEqual({ ok: false, code: "not_held" });

    const target = nextTable();
    const occupied = nextTable();
    await openTestSession(sql, tenant.restaurantId, occupied.id);
    expect(await transferTable({ ...actor(), tableSessionId: session, toTableId: occupied.id })).toEqual({ ok: false, code: "table_occupied" });
    expect(await transferTable({ ...actor(), tableSessionId: session, toTableId: target.id })).toEqual({ ok: true, qrOrderingEnabled: true });

    const [call] = await sql<{ id: string }[]>`
      insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
      values (${tenant.restaurantId}, ${target.id}, ${session}, 'waiter') returning id
    `;
    emitMock.mockClear();
    expect(await resolveServiceCall({ ...actor(), serviceCallId: call.id })).toEqual({ ok: true });
    expect(topicsOfLastPing()).toEqual(base);

    expect(await closeTable({ ...actor(), tableSessionId: session })).toEqual({ ok: false, code: "open_balance" });
  });
});

describe("waiter orders and served", () => {
  it("submitWaiterOrder is active, idempotent (same key → same order, one ping) and session-scoped", async () => {
    const session = await openTestSession(sql, tenant.restaurantId, nextTable().id, { qr: false });
    const input = waiterOrderInput([[menu.items.lemonade, 2]]);
    const first = await submitWaiterOrder({ ...actor(), tableSessionId: session, order: input });
    const second = await submitWaiterOrder({ ...actor(), tableSessionId: session, order: input });
    expect(first).toMatchObject({ ok: true, created: true });
    expect(second).toMatchObject({ ok: true, created: false });
    if (!first.ok || !second.ok) return;
    expect(second.ticketNo).toBe(first.ticketNo);
    expect(emitMock).toHaveBeenCalledTimes(1);
    const rows = await sql<{ status: string; source: string }[]>`select status, source from public.orders where idempotency_key = ${input.idempotencyKey}`;
    expect(rows).toEqual([{ status: "active", source: "waiter" }]);

    const foreignSession = await openTestSession(sql, other.restaurantId, other.tables[0].id);
    expect(await submitWaiterOrder({ ...actor(), tableSessionId: foreignSession, order: waiterOrderInput([[menu.items.lemonade, 1]]) })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await submitWaiterOrder({ ...actor(), tableSessionId: session, order: waiterOrderInput([[menu.items.soldOut, 1]]) })).toEqual({
      ok: false,
      code: "item_unavailable",
    });
  });

  it("served and its undo by the same waiter", async () => {
    const session = await openTestSession(sql, tenant.restaurantId, nextTable().id);
    await submitWaiterOrder({ ...actor(), tableSessionId: session, order: waiterOrderInput([[menu.items.lemonade, 1]]) });
    const [row] = await sql<{ id: string; version: number }[]>`
      update public.order_items set item_status = 'ready', ready_at = now(), version = version + 1
       where table_session_id = ${session} returning id, version
    `;
    const served = await setServed({ ...actor(), itemId: row.id, served: true, expectedVersion: row.version });
    expect(served).toMatchObject({ ok: true, itemStatus: "served" });
    if (!served.ok) return;
    expect(await setServed({ ...actor(), itemId: row.id, served: true, expectedVersion: row.version })).toEqual({ ok: false, code: "stale" });
    expect(await setServed({ ...actor(), itemId: row.id, served: false, expectedVersion: served.version })).toMatchObject({
      ok: true,
      itemStatus: "ready",
    });
  });
});

describe("waiter Server Actions: guards", () => {
  async function tokenFor(tenantRef: TestTenant, key: string): Promise<string> {
    return (await createStaffSession(tenantRef.restaurantId, tenantRef.staff[key].id)).token;
  }

  it("waiter surface: waiter and admin pass; kitchen and bar are role_forbidden", async () => {
    for (const [key, expected] of [
      ["waiter", true],
      ["admin", true],
      ["cook", false],
      ["barista", false],
    ] as const) {
      const result = await authenticateStaff({ slug: tenant.slug, token: await tokenFor(tenant, key), roles: SURFACE_ROLES.waiter });
      expect(result.ok, key).toBe(expected);
    }
  });

  it("no session → unauthorized; kitchen → forbidden; nothing is written", async () => {
    const table = nextTable();
    expect(await openTableAction(tenant.slug, { tableId: table.id, qrOrderingEnabled: false })).toEqual({ ok: false, code: "unauthorized" });
    currentToken = await tokenFor(tenant, "cook");
    expect(await openTableAction(tenant.slug, { tableId: table.id, qrOrderingEnabled: false })).toEqual({ ok: false, code: "forbidden" });
    expect((await sql`select 1 from public.table_sessions where table_id = ${table.id}`).length).toBe(0);
  });

  it("another tenant's waiter cannot act through this tenant's slug or on its rows", async () => {
    const table = nextTable();
    currentToken = await tokenFor(other, "waiter");
    expect(await openTableAction(tenant.slug, { tableId: table.id, qrOrderingEnabled: false })).toEqual({ ok: false, code: "unauthorized" });
    // Through its own slug, the foreign waiter cannot reach this tenant's table.
    expect(await openTableAction(other.slug, { tableId: table.id, qrOrderingEnabled: false })).toEqual({ ok: false, code: "not_found" });
    const session = await openTestSession(sql, tenant.restaurantId, table.id);
    const pending = await guestOrder(session, [[menu.items.soup, 1]]);
    expect(await approveOrderAction(other.slug, { orderId: pending })).toEqual({ ok: false, code: "not_found" });
    expect(await fireCourseAction(other.slug, { tableSessionId: session, course: "main" })).toEqual({ ok: false, code: "not_found" });
  });

  it("strict input: unknown keys (restaurantId, prices) are rejected", async () => {
    currentToken = await tokenFor(tenant, "waiter");
    const table = nextTable();
    expect(
      await openTableAction(tenant.slug, { tableId: table.id, qrOrderingEnabled: false, restaurantId: other.restaurantId }),
    ).toEqual({ ok: false, code: "invalid_input" });
    const session = await openTestSession(sql, tenant.restaurantId, nextTable().id);
    const order = waiterOrderInput([[menu.items.lemonade, 1]]);
    expect(
      await submitWaiterOrderAction(tenant.slug, {
        tableSessionId: session,
        order: { ...order, lines: [{ ...order.lines[0], unitPriceHuf: 1 }] },
      }),
    ).toEqual({ ok: false, code: "invalid_input" });
    const ok = await submitWaiterOrderAction(tenant.slug, { tableSessionId: session, order });
    expect(ok).toMatchObject({ ok: true, created: true });
    const [row] = await sql<{ created_by_staff_id: string }[]>`select created_by_staff_id from public.orders where idempotency_key = ${order.idempotencyKey}`;
    expect(row.created_by_staff_id).toBe(tenant.staff.waiter.id);
  });
});
