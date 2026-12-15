/**
 * Waiter RPCs (migration 0005, Phase 4A; CLAUDE.md §3.5, §3.6, §5.1, §5.3):
 * opening a table (one live session per table, also under concurrency), the
 * QR switch, approve (fired_at reset) / reject (reason required, never on the
 * KDS), session/course firing, transfer (free tables only), resolving service
 * calls, closing, plus role and cross-tenant guards.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDb, secretClient } from "../helpers/supabase";
import { createTestMenu, insertGuestSession, openTestSession, type TestMenu } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();
const client = secretClient();

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: {
      admin: ["admin", "5193"],
      waiter: ["waiter", "5823"],
      cook: ["kitchen", "7391"],
      barista: ["bar", "8264"],
    },
    tables: 60,
  });
  other = await createTestTenant(sql, { staff: { waiter: ["waiter", "5823"] }, tables: 2 });
  menu = await createTestMenu(sql, tenant.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

type Staff = "admin" | "waiter" | "cook" | "barista";
const staff = (key: Staff) => tenant.staff[key].id;
const nextTable = () => tenant.tables[tableIndex++];

type Rpc<T> = { data: T | null; code: string | null };

async function rpc<T = Record<string, unknown>>(fn: string, args: Record<string, unknown>): Promise<Rpc<T>> {
  const { data, error } = await client.rpc(fn, args);
  if (error) return { data: null, code: /GF_[A-Z_]+/.exec(error.message)?.[0] ?? error.message };
  return { data: data as T, code: null };
}

function openTable(who: Staff, tableId: string, qr = false, pin = "4821", restaurantId = tenant.restaurantId) {
  return rpc<{ table_session_id: string; created: boolean; qr_ordering_enabled: boolean }>("open_table_session_tx", {
    p_restaurant_id: restaurantId,
    p_staff_id: staff(who),
    p_table_id: tableId,
    p_qr_ordering_enabled: qr,
    p_session_pin: pin,
  });
}

/** An order on a session. Lines: [menuItemId, quantity, optionIds?]. */
async function placeOrder(sessionId: string, lines: [string, number, string[]?][], source: "waiter" | "guest" = "waiter") {
  const guestSessionId = source === "guest" ? await insertGuestSession(sql, tenant.restaurantId, sessionId) : null;
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: sessionId,
    p_source: source,
    p_staff_id: source === "waiter" ? staff("waiter") : null,
    p_guest_session_id: guestSessionId,
    p_idempotency_key: randomUUID(),
    p_items: lines.map(([id, quantity, options]) => ({ menu_item_id: id, quantity, option_ids: options ?? [] })),
    p_main_after_starter: true,
    p_dessert_now: false,
  });
  if (error) throw new Error(error.message);
  return (data as { order_id: string }).order_id;
}

async function sessionWithQr(): Promise<string> {
  await sql`update public.restaurants set ordering_mode = 'waiter_approval' where id = ${tenant.restaurantId}`;
  return openTestSession(sql, tenant.restaurantId, nextTable().id, { qr: true });
}

interface ItemRow {
  id: string;
  menu_item_id: string;
  course: string;
  course_status: string;
  item_status: string;
  quantity: number;
  cancelled_quantity: number;
  version: number;
  fired_at: Date | null;
}

async function itemsOf(orderId: string): Promise<ItemRow[]> {
  return sql<ItemRow[]>`
    select id, menu_item_id, course, course_status, item_status, quantity, cancelled_quantity, version, fired_at
      from public.order_items where order_id = ${orderId} order by created_at, id
  `;
}

async function eventTypes(sessionId: string): Promise<string[]> {
  const rows = await sql<{ event_type: string }[]>`
    select event_type from public.order_events where table_session_id = ${sessionId} order by created_at, id
  `;
  return rows.map((row) => row.event_type);
}

describe("open_table_session_tx", () => {
  it("opens a session with the PIN, QR flag, opener and an event", async () => {
    const table = nextTable();
    const result = await openTable("waiter", table.id, true, "5917");
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ created: true, qr_ordering_enabled: true });
    const [row] = await sql<{ status: string; session_pin: string; qr_ordering_enabled: boolean; opened_by_staff_id: string }[]>`
      select status, session_pin, qr_ordering_enabled, opened_by_staff_id from public.table_sessions
       where id = ${result.data!.table_session_id}
    `;
    expect(row).toEqual({ status: "open", session_pin: "5917", qr_ordering_enabled: true, opened_by_staff_id: staff("waiter") });
    expect(await eventTypes(result.data!.table_session_id)).toEqual(["session_opened"]);
  });

  it("opening the same table twice returns the same single session (QR flag untouched)", async () => {
    const table = nextTable();
    const first = await openTable("waiter", table.id, false);
    const second = await openTable("admin", table.id, true);
    expect(second.data).toMatchObject({
      table_session_id: first.data!.table_session_id,
      created: false,
      qr_ordering_enabled: false,
    });
    const rows = await sql`select 1 from public.table_sessions where table_id = ${table.id} and status <> 'closed'`;
    expect(rows.length).toBe(1);
  });

  it("concurrent opens of one table produce exactly one session", async () => {
    const table = nextTable();
    const results = await Promise.all(Array.from({ length: 5 }, () => openTable("waiter", table.id)));
    expect(results.every((result) => result.code === null)).toBe(true);
    expect(new Set(results.map((result) => result.data!.table_session_id)).size).toBe(1);
    expect(results.filter((result) => result.data!.created)).toHaveLength(1);
  });

  it.each(["123", "12345", "abcd", ""])("rejects a malformed PIN %j", async (pin) => {
    expect((await openTable("waiter", nextTable().id, false, pin)).code).toBe("GF_INVALID_INPUT");
  });

  it("kitchen and bar staff cannot open tables", async () => {
    const table = nextTable();
    expect((await openTable("cook", table.id)).code).toBe("GF_FORBIDDEN");
    expect((await openTable("barista", table.id)).code).toBe("GF_FORBIDDEN");
  });

  it("cannot open another tenant's table, nor act as another tenant's staff", async () => {
    expect((await openTable("waiter", other.tables[0].id)).code).toBe("GF_NOT_FOUND");
    const asForeign = await rpc("open_table_session_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: other.staff.waiter.id,
      p_table_id: nextTable().id,
      p_qr_ordering_enabled: false,
      p_session_pin: "4821",
    });
    expect(asForeign.code).toBe("GF_STAFF_INVALID");
  });

  it("cannot open an inactive table", async () => {
    const table = nextTable();
    await sql`update public.tables set is_active = false where id = ${table.id}`;
    expect((await openTable("waiter", table.id)).code).toBe("GF_NOT_FOUND");
  });
});

describe("set_qr_ordering_tx", () => {
  it("switching off deletes the session's guest sessions; same value is a no-op", async () => {
    const session = await sessionWithQr();
    await insertGuestSession(sql, tenant.restaurantId, session);
    const args = { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_table_session_id: session };

    expect((await rpc("set_qr_ordering_tx", { ...args, p_enabled: true })).data).toMatchObject({ changed: false });
    const off = await rpc("set_qr_ordering_tx", { ...args, p_enabled: false });
    expect(off.data).toMatchObject({ changed: true, qr_ordering_enabled: false });
    expect((await sql`select 1 from public.guest_sessions where table_session_id = ${session}`).length).toBe(0);
    expect(await eventTypes(session)).toEqual(["qr_ordering_changed"]);
  });

  it("is refused for kitchen staff and on closed sessions", async () => {
    const session = await sessionWithQr();
    const base = { p_restaurant_id: tenant.restaurantId, p_table_session_id: session, p_enabled: false };
    expect((await rpc("set_qr_ordering_tx", { ...base, p_staff_id: staff("cook") })).code).toBe("GF_FORBIDDEN");
    await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${session}`;
    expect((await rpc("set_qr_ordering_tx", { ...base, p_staff_id: staff("waiter") })).code).toBe("GF_SESSION_NOT_OPEN");
  });
});

describe("approve_order_tx", () => {
  it("activates the order and resets fired_at of fired items to the approval time", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 1], [menu.items.lemonade, 2], [menu.items.steak, 1]], "guest");
    await sql`update public.order_items set fired_at = now() - interval '20 minutes' where order_id = ${orderId} and course_status = 'fired'`;
    const before = await itemsOf(orderId);

    const result = await rpc<{ status: string; stations: string[] }>("approve_order_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_order_id: orderId,
    });
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ status: "active", stations: ["bar", "kitchen"] });

    const [order] = await sql<{ status: string; approved_by_staff_id: string; approved_at: Date }[]>`
      select status, approved_by_staff_id, approved_at from public.orders where id = ${orderId}
    `;
    expect(order.status).toBe("active");
    expect(order.approved_by_staff_id).toBe(staff("waiter"));

    for (const row of await itemsOf(orderId)) {
      const old = before.find((item) => item.id === row.id)!;
      if (row.course_status === "fired") {
        expect(row.fired_at!.getTime()).toBe(order.approved_at.getTime());
        expect(row.version).toBe(old.version + 1);
      } else {
        expect(row.course).toBe("main");
        expect(row.fired_at).toBeNull();
      }
    }
    expect(await eventTypes(session)).toContain("order_approved");
  });

  it("a second decision on the same order fails with GF_ORDER_NOT_PENDING", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 1]], "guest");
    const args = { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_order_id: orderId };
    expect((await rpc("approve_order_tx", args)).code).toBeNull();
    expect((await rpc("approve_order_tx", args)).code).toBe("GF_ORDER_NOT_PENDING");
    expect((await rpc("reject_order_tx", { ...args, p_reason: "other" })).code).toBe("GF_ORDER_NOT_PENDING");
  });

  it("only waiter/admin of the same tenant may approve", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 1]], "guest");
    expect((await rpc("approve_order_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("cook"), p_order_id: orderId })).code).toBe("GF_FORBIDDEN");
    expect((await rpc("approve_order_tx", { p_restaurant_id: other.restaurantId, p_staff_id: other.staff.waiter.id, p_order_id: orderId })).code).toBe("GF_NOT_FOUND");
    expect((await rpc("approve_order_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("admin"), p_order_id: orderId })).code).toBeNull();
  });
});

describe("reject_order_tx", () => {
  it("requires a valid reason code", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 1]], "guest");
    const base = { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_order_id: orderId };
    expect((await rpc("reject_order_tx", { ...base, p_reason: null })).code).toBe("GF_INVALID_INPUT");
    expect((await rpc("reject_order_tx", { ...base, p_reason: "because" })).code).toBe("GF_INVALID_INPUT");
    const [order] = await sql<{ status: string }[]>`select status from public.orders where id = ${orderId}`;
    expect(order.status).toBe("pending_approval");
  });

  it("rejects the order, cancels every item, records the reason and never reaches the KDS", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 2], [menu.items.lemonade, 1]], "guest");
    const result = await rpc("reject_order_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_order_id: orderId,
      p_reason: "out_of_stock",
    });
    expect(result.data).toMatchObject({ status: "rejected" });
    for (const row of await itemsOf(orderId)) {
      expect(row.item_status).toBe("cancelled");
      expect(row.cancelled_quantity).toBe(row.quantity);
    }
    const [event] = await sql<{ reason: string; actor_staff_id: string }[]>`
      select reason, actor_staff_id from public.order_events where order_id = ${orderId} and event_type = 'order_rejected'
    `;
    expect(event).toEqual({ reason: "out_of_stock", actor_staff_id: staff("waiter") });

    // The KDS RPCs refuse to touch its items.
    const soup = (await itemsOf(orderId))[0];
    const move = await rpc("transition_item_status_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("cook"),
      p_item_id: soup.id,
      p_to_status: "preparing",
      p_expected_version: soup.version,
    });
    expect(move.code).toBe("GF_ORDER_NOT_ACTIVE");
  });

  it("cannot reject an active (waiter) order", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.soup, 1]]);
    const result = await rpc("reject_order_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_order_id: orderId,
      p_reason: "duplicate",
    });
    expect(result.code).toBe("GF_ORDER_NOT_PENDING");
  });
});

describe("fire_course_tx (session + course)", () => {
  function fireCourse(who: Staff, sessionId: string, course: string) {
    return rpc<{ fired_count: number; stations: string[] }>("fire_course_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff(who),
      p_table_session_id: sessionId,
      p_course: course,
    });
  }

  it("fires only the held items of that course in that session", async () => {
    const session = await sessionWithQr();
    const otherSession = await sessionWithQr();
    const a = await placeOrder(session, [[menu.items.soup, 1], [menu.items.steak, 2], [menu.items.cake, 1]]);
    const b = await placeOrder(session, [[menu.items.pork, 1, [menu.options.fries]]]);
    const pending = await placeOrder(session, [[menu.items.soup, 1], [menu.items.steak, 1]], "guest");
    const elsewhere = await placeOrder(otherSession, [[menu.items.soup, 1], [menu.items.steak, 1]]);

    const result = await fireCourse("waiter", session, "main");
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ fired_count: 2, stations: ["kitchen"] });

    const byCourse = async (orderId: string, course: string) =>
      (await itemsOf(orderId)).filter((row) => row.course === course).map((row) => row.course_status);
    expect(await byCourse(a, "main")).toEqual(["fired"]);
    expect(await byCourse(b, "main")).toEqual(["fired"]);
    expect(await byCourse(a, "dessert")).toEqual(["held"]);
    expect(await byCourse(pending, "main")).toEqual(["held"]);
    expect(await byCourse(elsewhere, "main")).toEqual(["held"]);

    const fired = (await itemsOf(a)).find((row) => row.course === "main")!;
    expect(fired.fired_at).not.toBeNull();
    const events = await sql<{ payload: { mode: string; course: string } }[]>`
      select payload from public.order_events where order_item_id = ${fired.id} and event_type = 'item_fired'
    `;
    expect(events.map((event) => event.payload)).toEqual([{ course: "main", mode: "course" }]);

    expect((await fireCourse("waiter", session, "main")).code).toBe("GF_NOT_HELD");
    expect((await fireCourse("admin", session, "dessert")).data).toMatchObject({ fired_count: 1 });
  });

  it("rejects bad courses, kitchen staff and other tenants", async () => {
    const session = await sessionWithQr();
    await placeOrder(session, [[menu.items.cake, 1]]);
    expect((await fireCourse("waiter", session, "starter")).code).toBe("GF_INVALID_INPUT");
    expect((await fireCourse("cook", session, "dessert")).code).toBe("GF_FORBIDDEN");
    const foreign = await rpc("fire_course_tx", {
      p_restaurant_id: other.restaurantId,
      p_staff_id: other.staff.waiter.id,
      p_table_session_id: session,
      p_course: "dessert",
    });
    expect(foreign.code).toBe("GF_NOT_FOUND");
  });

  it("the single-item mode (KDS) still works next to the overload", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.cake, 1]]);
    const cake = (await itemsOf(orderId))[0];
    const single = await rpc("fire_course_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("cook"),
      p_item_id: cake.id,
    });
    expect(single.code).toBeNull();
  });
});

describe("transfer_table_tx", () => {
  function transfer(sessionId: string, toTableId: string, who: Staff = "waiter") {
    return rpc("transfer_table_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff(who),
      p_table_session_id: sessionId,
      p_to_table_id: toTableId,
    });
  }

  it("moves the session, its guest sessions and open service calls to a free table", async () => {
    const from = nextTable();
    const to = nextTable();
    const session = await openTestSession(sql, tenant.restaurantId, from.id, { qr: true });
    const guest = await insertGuestSession(sql, tenant.restaurantId, session);
    await sql`
      insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
      values (${tenant.restaurantId}, ${from.id}, ${session}, 'waiter')
    `;

    const result = await transfer(session, to.id);
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ from_table_id: from.id, to_table_id: to.id, qr_ordering_enabled: true });

    const [moved] = await sql<{ table_id: string; status: string }[]>`select table_id, status from public.table_sessions where id = ${session}`;
    expect(moved).toEqual({ table_id: to.id, status: "open" });
    expect((await sql`select 1 from public.guest_sessions where id = ${guest}`).length).toBe(1);
    const calls = await sql<{ table_id: string }[]>`select table_id from public.service_calls where table_session_id = ${session}`;
    expect(calls.map((call) => call.table_id)).toEqual([to.id]);
    expect((await sql`select 1 from public.table_sessions where table_id = ${from.id} and status <> 'closed'`).length).toBe(0);
    expect(await eventTypes(session)).toContain("table_transferred");
  });

  it("refuses an occupied target table", async () => {
    const a = nextTable();
    const b = nextTable();
    const session = await openTestSession(sql, tenant.restaurantId, a.id);
    await openTestSession(sql, tenant.restaurantId, b.id);
    expect((await transfer(session, b.id)).code).toBe("GF_TABLE_OCCUPIED");
    const [row] = await sql<{ table_id: string }[]>`select table_id from public.table_sessions where id = ${session}`;
    expect(row.table_id).toBe(a.id);
  });

  it("refuses the same table, inactive or foreign tables, and kitchen staff", async () => {
    const a = nextTable();
    const inactive = nextTable();
    await sql`update public.tables set is_active = false where id = ${inactive.id}`;
    const session = await openTestSession(sql, tenant.restaurantId, a.id);
    expect((await transfer(session, a.id)).code).toBe("GF_INVALID_INPUT");
    expect((await transfer(session, inactive.id)).code).toBe("GF_NOT_FOUND");
    expect((await transfer(session, other.tables[0].id)).code).toBe("GF_NOT_FOUND");
    expect((await transfer(session, nextTable().id, "cook")).code).toBe("GF_FORBIDDEN");
  });
});

describe("resolve_service_call_tx", () => {
  it("resolves once (idempotent afterwards) with an event", async () => {
    const table = nextTable();
    const session = await openTestSession(sql, tenant.restaurantId, table.id);
    const [call] = await sql<{ id: string }[]>`
      insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
      values (${tenant.restaurantId}, ${table.id}, ${session}, 'bill') returning id
    `;
    const args = { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_service_call_id: call.id };
    expect((await rpc("resolve_service_call_tx", args)).data).toMatchObject({ changed: true });
    expect((await rpc("resolve_service_call_tx", args)).data).toMatchObject({ changed: false });
    const [row] = await sql<{ status: string; resolved_by_staff_id: string }[]>`
      select status, resolved_by_staff_id from public.service_calls where id = ${call.id}
    `;
    expect(row).toEqual({ status: "resolved", resolved_by_staff_id: staff("waiter") });
    expect(await eventTypes(session)).toEqual(["service_call_resolved"]);
    expect((await rpc("resolve_service_call_tx", { ...args, p_staff_id: staff("cook") })).code).toBe("GF_FORBIDDEN");
    expect(
      (await rpc("resolve_service_call_tx", { ...args, p_restaurant_id: other.restaurantId, p_staff_id: other.staff.waiter.id }))
        .code,
    ).toBe("GF_NOT_FOUND");
  });
});

describe("close_table_session_tx", () => {
  function close(sessionId: string, who: Staff = "waiter") {
    return rpc<{ completed_orders: number; qr_ordering_enabled: boolean }>("close_table_session_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff(who),
      p_table_session_id: sessionId,
    });
  }

  it("closes an empty session, deletes guest sessions and resolves open calls", async () => {
    const table = nextTable();
    const session = await openTestSession(sql, tenant.restaurantId, table.id, { qr: true });
    await insertGuestSession(sql, tenant.restaurantId, session);
    await sql`
      insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
      values (${tenant.restaurantId}, ${table.id}, ${session}, 'cutlery')
    `;
    const result = await close(session);
    expect(result.data).toMatchObject({ completed_orders: 0, qr_ordering_enabled: true });
    const [row] = await sql<{ status: string; closed_at: Date | null }[]>`select status, closed_at from public.table_sessions where id = ${session}`;
    expect(row.status).toBe("closed");
    expect(row.closed_at).not.toBeNull();
    expect((await sql`select 1 from public.guest_sessions where table_session_id = ${session}`).length).toBe(0);
    expect((await sql`select 1 from public.service_calls where table_session_id = ${session} and status = 'open'`).length).toBe(0);
    expect(await eventTypes(session)).toContain("session_closed");
    expect((await close(session)).code).toBe("GF_SESSION_NOT_OPEN");
  });

  it("refuses while orders are pending or items are unpaid; closes once everything is voided", async () => {
    const session = await sessionWithQr();
    const pending = await placeOrder(session, [[menu.items.soup, 1]], "guest");
    expect((await close(session)).code).toBe("GF_PENDING_ORDERS");

    await rpc("reject_order_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_order_id: pending, p_reason: "duplicate" });
    const active = await placeOrder(session, [[menu.items.lemonade, 2]]);
    expect((await close(session)).code).toBe("GF_OPEN_BALANCE");

    const [lemonade] = await itemsOf(active);
    const voided = await rpc("void_order_item_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_item_id: lemonade.id,
      p_quantity: 2,
      p_reason: "guest_request",
      p_expected_version: null,
    });
    expect(voided.code).toBeNull();

    const result = await close(session);
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ completed_orders: 1 });
    const statuses = await sql<{ status: string }[]>`select status from public.orders where table_session_id = ${session} order by ticket_no`;
    expect(statuses.map((row) => row.status)).toEqual(["rejected", "completed"]);
  });

  it("counts completed payment allocations as paid (refunded ones do not)", async () => {
    const session = await sessionWithQr();
    const orderId = await placeOrder(session, [[menu.items.lemonade, 1]]);
    const [lemonade] = await itemsOf(orderId);
    const [payment] = await sql<{ id: string }[]>`
      insert into public.payments (restaurant_id, table_session_id, method, status, items_gross_huf, service_fee_huf,
                                   service_fee_waived, tip_huf, rounding_huf, total_huf, vat_breakdown,
                                   idempotency_key, created_by_staff_id, refunded_at, refunded_by_staff_id, refund_reason)
      values (${tenant.restaurantId}, ${session}, 'card', 'refunded', 1000, 0, false, 0, 0, 1000, '[]'::jsonb,
              ${randomUUID()}, ${staff("waiter")}, now(), ${staff("waiter")}, 'teszt')
      returning id
    `;
    await sql`
      insert into public.payment_allocations (restaurant_id, payment_id, order_item_id, amount_huf)
      values (${tenant.restaurantId}, ${payment.id}, ${lemonade.id}, 1000)
    `;
    expect((await close(session)).code).toBe("GF_OPEN_BALANCE");

    await sql`update public.payments set status = 'completed', refunded_at = null, refunded_by_staff_id = null, refund_reason = null where id = ${payment.id}`;
    expect((await close(session)).code).toBeNull();
  });

  it("is refused for kitchen staff and other tenants", async () => {
    const session = await openTestSession(sql, tenant.restaurantId, nextTable().id);
    expect((await close(session, "cook")).code).toBe("GF_FORBIDDEN");
    const foreign = await rpc("close_table_session_tx", {
      p_restaurant_id: other.restaurantId,
      p_staff_id: other.staff.waiter.id,
      p_table_session_id: session,
    });
    expect(foreign.code).toBe("GF_NOT_FOUND");
  });
});
