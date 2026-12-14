/**
 * KDS RPCs (migration 0004, CLAUDE.md §5.3–§5.5, §3.6): the item state machine
 * with undo windows and optimistic locking, partial voids (blocked when paid),
 * single-item firing, station isolation, role rules, and the Phase 2 rule that
 * items of pending_approval orders never move on the KDS.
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
      waiter2: ["waiter", "6047"],
      cook: ["kitchen", "7391"],
      cook2: ["kitchen", "7402"],
      barista: ["bar", "8264"],
    },
    tables: 40,
  });
  other = await createTestTenant(sql, { staff: { cook: ["kitchen", "7391"] }, tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

type Staff = "admin" | "waiter" | "waiter2" | "cook" | "cook2" | "barista";
const staff = (key: Staff) => tenant.staff[key].id;

interface ItemRow {
  id: string;
  menu_item_id: string;
  station: string;
  course_status: string;
  item_status: string;
  quantity: number;
  cancelled_quantity: number;
  version: number;
  fired_at: Date | null;
  started_at: Date | null;
  ready_at: Date | null;
  served_at: Date | null;
}

async function freshSession(): Promise<string> {
  const table = tenant.tables[tableIndex++];
  return openTestSession(sql, tenant.restaurantId, table.id);
}

/** A waiter order (always active). Lines: [menuItemId, quantity, optionIds?]. */
async function waiterOrder(lines: [string, number, string[]?][], sessionId?: string) {
  const session = sessionId ?? (await freshSession());
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: session,
    p_source: "waiter",
    p_staff_id: staff("waiter"),
    p_guest_session_id: null,
    p_idempotency_key: randomUUID(),
    p_items: lines.map(([id, quantity, options]) => ({ menu_item_id: id, quantity, option_ids: options ?? [] })),
    p_main_after_starter: true,
    p_dessert_now: false,
  });
  if (error) throw new Error(error.message);
  const orderId = (data as { order_id: string }).order_id;
  return { orderId, sessionId: session, items: await itemsOf(orderId) };
}

async function itemsOf(orderId: string): Promise<ItemRow[]> {
  return sql<ItemRow[]>`
    select id, menu_item_id, station, course_status, item_status, quantity, cancelled_quantity, version,
           fired_at, started_at, ready_at, served_at
      from public.order_items where order_id = ${orderId} order by created_at, id
  `;
}

async function item(id: string): Promise<ItemRow> {
  const [row] = await sql<ItemRow[]>`
    select id, menu_item_id, station, course_status, item_status, quantity, cancelled_quantity, version,
           fired_at, started_at, ready_at, served_at
      from public.order_items where id = ${id}
  `;
  return row;
}

function byMenuItem(items: ItemRow[], menuItemId: string): ItemRow {
  const found = items.find((row) => row.menu_item_id === menuItemId);
  if (!found) throw new Error("item not in order");
  return found;
}

type RpcResult = { data: { version: number; item_status: string; course_status: string; station: string } | null; code: string | null };

async function rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult> {
  const { data, error } = await client.rpc(fn, args);
  if (error) return { data: null, code: /GF_[A-Z_]+/.exec(error.message)?.[0] ?? error.message };
  return { data: data as RpcResult["data"], code: null };
}

function transition(who: Staff, itemId: string, to: string, version: number, restaurantId = tenant.restaurantId) {
  return rpc("transition_item_status_tx", {
    p_restaurant_id: restaurantId,
    p_staff_id: staff(who),
    p_item_id: itemId,
    p_to_status: to,
    p_expected_version: version,
  });
}

function voidItem(who: Staff, itemId: string, quantity: number, reason: string | null = "guest_request", version: number | null = null) {
  return rpc("void_order_item_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_staff_id: staff(who),
    p_item_id: itemId,
    p_quantity: quantity,
    p_reason: reason,
    p_expected_version: version,
  });
}

function fire(who: Staff, itemId: string) {
  return rpc("fire_course_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff(who), p_item_id: itemId });
}

async function eventsOf(itemId: string) {
  return sql<{ event_type: string; actor_type: string; actor_staff_id: string | null; reason: string | null; payload: Record<string, unknown> }[]>`
    select event_type, actor_type, actor_staff_id, reason, payload
      from public.order_events where order_item_id = ${itemId} order by created_at
  `;
}

/** A kitchen starter (fired, queued) in a fresh active order. */
async function freshSoup(quantity = 1) {
  const order = await waiterOrder([[menu.items.soup, quantity]]);
  return order.items[0];
}

describe("transition_item_status_tx: forward moves", () => {
  it("queued → preparing → ready (kitchen) → served (waiter), with timestamps, versions and events", async () => {
    const soup = await freshSoup();
    expect(soup.item_status).toBe("queued");

    const start = await transition("cook", soup.id, "preparing", soup.version);
    expect(start.code).toBeNull();
    expect(start.data).toMatchObject({ item_status: "preparing", version: soup.version + 1, station: "kitchen" });
    let row = await item(soup.id);
    expect(row.started_at).not.toBeNull();

    const ready = await transition("cook", soup.id, "ready", row.version);
    expect(ready.code).toBeNull();
    row = await item(soup.id);
    expect(row.item_status).toBe("ready");
    expect(row.ready_at).not.toBeNull();

    const served = await transition("waiter", soup.id, "served", row.version);
    expect(served.code).toBeNull();
    row = await item(soup.id);
    expect(row.item_status).toBe("served");
    expect(row.served_at).not.toBeNull();
    expect(row.version).toBe(soup.version + 3);

    const events = await eventsOf(soup.id);
    expect(events.map((event) => event.event_type)).toEqual([
      "item_status_changed",
      "item_status_changed",
      "item_status_changed",
    ]);
    expect(events[0]).toMatchObject({ actor_type: "staff", actor_staff_id: staff("cook"), payload: { from: "queued", to: "preparing" } });
    expect(events[2]).toMatchObject({ actor_staff_id: staff("waiter"), payload: { from: "ready", to: "served" } });
  });

  it("admin may do every forward move", async () => {
    const soup = await freshSoup();
    expect((await transition("admin", soup.id, "preparing", 1)).code).toBeNull();
    expect((await transition("admin", soup.id, "ready", 2)).code).toBeNull();
    expect((await transition("admin", soup.id, "served", 3)).code).toBeNull();
  });

  it.each([
    ["queued", "ready"],
    ["queued", "served"],
    ["queued", "queued"],
  ])("rejects %s → %s", async (_from, to) => {
    const soup = await freshSoup();
    expect((await transition("cook", soup.id, to, soup.version)).code).toBe("GF_INVALID_TRANSITION");
  });

  it("rejects preparing → served and unknown target statuses", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    expect((await transition("admin", soup.id, "served", 2)).code).toBe("GF_INVALID_TRANSITION");
    expect((await transition("admin", soup.id, "cancelled", 2)).code).toBe("GF_INVALID_INPUT");
  });

  it("role rules: a waiter cannot start or finish, a cook cannot serve", async () => {
    const soup = await freshSoup();
    expect((await transition("waiter", soup.id, "preparing", 1)).code).toBe("GF_FORBIDDEN");
    await transition("cook", soup.id, "preparing", 1);
    expect((await transition("waiter", soup.id, "ready", 2)).code).toBe("GF_FORBIDDEN");
    await transition("cook", soup.id, "ready", 2);
    expect((await transition("cook", soup.id, "served", 3)).code).toBe("GF_FORBIDDEN");
  });

  it("stale expected_version → GF_STALE and nothing changes", async () => {
    const soup = await freshSoup();
    expect((await transition("cook", soup.id, "preparing", soup.version + 1)).code).toBe("GF_STALE");
    await transition("cook", soup.id, "preparing", soup.version);
    expect((await transition("cook2", soup.id, "ready", soup.version)).code).toBe("GF_STALE");
    const row = await item(soup.id);
    expect(row.item_status).toBe("preparing");
    expect(row.version).toBe(soup.version + 1);
  });

  it("a held item cannot be transitioned (GF_NOT_FIRED)", async () => {
    const order = await waiterOrder([[menu.items.soup, 1], [menu.items.steak, 1]]);
    const steak = byMenuItem(order.items, menu.items.steak);
    expect(steak.course_status).toBe("held");
    expect((await transition("cook", steak.id, "preparing", steak.version)).code).toBe("GF_NOT_FIRED");
  });

  it("a cancelled item cannot be transitioned", async () => {
    const soup = await freshSoup();
    expect((await voidItem("cook", soup.id, 1)).code).toBeNull();
    const row = await item(soup.id);
    expect(row.item_status).toBe("cancelled");
    expect((await transition("cook", soup.id, "preparing", row.version)).code).toBe("GF_INVALID_TRANSITION");
  });
});

describe("transition_item_status_tx: undo", () => {
  it("same actor within 10 s undoes preparing → queued and clears started_at", async () => {
    const soup = await freshSoup();
    const start = await transition("cook", soup.id, "preparing", 1);
    const undo = await transition("cook", soup.id, "queued", start.data!.version);
    expect(undo.code).toBeNull();
    const row = await item(soup.id);
    expect(row).toMatchObject({ item_status: "queued", started_at: null, version: 3 });
    const events = await eventsOf(soup.id);
    expect(events.at(-1)).toMatchObject({ event_type: "item_status_undone", payload: { from: "preparing", to: "queued" } });
  });

  it("same actor undoes ready → preparing and clears ready_at only", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    await transition("cook", soup.id, "ready", 2);
    expect((await transition("cook", soup.id, "preparing", 3)).code).toBeNull();
    const row = await item(soup.id);
    expect(row.item_status).toBe("preparing");
    expect(row.ready_at).toBeNull();
    expect(row.started_at).not.toBeNull();
  });

  it("a waiter undoes served → ready", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    await transition("cook", soup.id, "ready", 2);
    await transition("waiter", soup.id, "served", 3);
    expect((await transition("waiter2", soup.id, "ready", 4)).code).toBe("GF_FORBIDDEN");
    expect((await transition("waiter", soup.id, "ready", 4)).code).toBeNull();
    expect((await item(soup.id)).served_at).toBeNull();
  });

  it("another staff user cannot undo (GF_FORBIDDEN), not even an admin", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    expect((await transition("cook2", soup.id, "queued", 2)).code).toBe("GF_FORBIDDEN");
    expect((await transition("admin", soup.id, "queued", 2)).code).toBe("GF_FORBIDDEN");
  });

  it("after 10 s the undo window is closed (GF_UNDO_EXPIRED)", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    await sql`update public.order_items set started_at = now() - interval '11 seconds' where id = ${soup.id}`;
    expect((await transition("cook", soup.id, "queued", 2)).code).toBe("GF_UNDO_EXPIRED");
    expect((await item(soup.id)).item_status).toBe("preparing");
  });

  it("an undo cannot be undone again (the latest event must be the forward move)", async () => {
    const soup = await freshSoup();
    await transition("cook", soup.id, "preparing", 1);
    await transition("cook", soup.id, "ready", 2);
    await transition("cook", soup.id, "preparing", 3); // undo ready
    expect((await transition("cook", soup.id, "queued", 4)).code).toBe("GF_FORBIDDEN");
  });
});

describe("station isolation", () => {
  it("bar staff cannot transition, void or fire kitchen items; kitchen staff cannot touch bar items", async () => {
    const order = await waiterOrder([[menu.items.soup, 1], [menu.items.steak, 1], [menu.items.lemonade, 1]]);
    const soup = byMenuItem(order.items, menu.items.soup);
    const steak = byMenuItem(order.items, menu.items.steak);
    const lemonade = byMenuItem(order.items, menu.items.lemonade);

    expect((await transition("barista", soup.id, "preparing", soup.version)).code).toBe("GF_FORBIDDEN");
    expect((await voidItem("barista", soup.id, 1)).code).toBe("GF_FORBIDDEN");
    expect((await fire("barista", steak.id)).code).toBe("GF_FORBIDDEN");
    expect((await transition("cook", lemonade.id, "preparing", lemonade.version)).code).toBe("GF_FORBIDDEN");
    expect((await voidItem("cook", lemonade.id, 1)).code).toBe("GF_FORBIDDEN");

    expect((await transition("barista", lemonade.id, "preparing", lemonade.version)).code).toBeNull();
    expect((await transition("cook", soup.id, "preparing", soup.version)).code).toBeNull();
    expect((await item(steak.id)).course_status).toBe("held");
  });

  it("an inactive staff user cannot act", async () => {
    const soup = await freshSoup();
    await sql`update public.staff_users set is_active = false where id = ${staff("cook2")}`;
    try {
      expect((await transition("cook2", soup.id, "preparing", 1)).code).toBe("GF_STAFF_INVALID");
    } finally {
      await sql`update public.staff_users set is_active = true where id = ${staff("cook2")}`;
    }
  });

  it("another tenant's restaurant id or staff cannot reach the item (GF_NOT_FOUND / GF_STAFF_INVALID)", async () => {
    const soup = await freshSoup();
    const foreign = await client.rpc("transition_item_status_tx", {
      p_restaurant_id: other.restaurantId,
      p_staff_id: other.staff.cook.id,
      p_item_id: soup.id,
      p_to_status: "preparing",
      p_expected_version: 1,
    });
    expect(foreign.error?.message).toMatch(/GF_NOT_FOUND/);
    const foreignStaff = await client.rpc("transition_item_status_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: other.staff.cook.id,
      p_item_id: soup.id,
      p_to_status: "preparing",
      p_expected_version: 1,
    });
    expect(foreignStaff.error?.message).toMatch(/GF_STAFF_INVALID/);
    expect((await item(soup.id)).item_status).toBe("queued");
  });
});

describe("pending_approval orders never move on the KDS", () => {
  it("their fired drinks/starters and held mains reject transition, void and fire", async () => {
    const sessionId = await freshSession();
    const guestSessionId = await insertGuestSession(sql, tenant.restaurantId, sessionId);
    const { data, error } = await client.rpc("create_order_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_table_session_id: sessionId,
      p_source: "guest",
      p_staff_id: null,
      p_guest_session_id: guestSessionId,
      p_idempotency_key: randomUUID(),
      p_items: [
        { menu_item_id: menu.items.soup, quantity: 1 },
        { menu_item_id: menu.items.steak, quantity: 1 },
      ],
    });
    expect(error).toBeNull();
    expect((data as { status: string }).status).toBe("pending_approval");
    const items = await itemsOf((data as { order_id: string }).order_id);
    const soup = byMenuItem(items, menu.items.soup);
    const steak = byMenuItem(items, menu.items.steak);
    expect(soup.course_status).toBe("fired");

    expect((await transition("cook", soup.id, "preparing", soup.version)).code).toBe("GF_ORDER_NOT_ACTIVE");
    expect((await voidItem("cook", soup.id, 1)).code).toBe("GF_ORDER_NOT_ACTIVE");
    expect((await fire("cook", steak.id)).code).toBe("GF_ORDER_NOT_ACTIVE");
    expect(await eventsOf(soup.id)).toEqual([]);
  });

  it("a closed session's items cannot move either", async () => {
    const order = await waiterOrder([[menu.items.soup, 1]]);
    await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${order.sessionId}`;
    expect((await transition("cook", order.items[0].id, "preparing", 1)).code).toBe("GF_SESSION_NOT_OPEN");
  });
});

describe("void_order_item_tx", () => {
  it("partial void math: 3 → void 1 → active 2 → void 2 → cancelled; payload records started", async () => {
    const order = await waiterOrder([[menu.items.soup, 3]]);
    const soup = order.items[0];

    const first = await voidItem("cook", soup.id, 1, "out_of_stock", soup.version);
    expect(first.code).toBeNull();
    let row = await item(soup.id);
    expect(row).toMatchObject({ cancelled_quantity: 1, item_status: "queued", version: soup.version + 1 });

    await transition("cook", soup.id, "preparing", row.version);
    row = await item(soup.id);
    const second = await voidItem("cook", soup.id, 2, "kitchen_issue");
    expect(second.code).toBeNull();
    row = await item(soup.id);
    expect(row).toMatchObject({ cancelled_quantity: 3, item_status: "cancelled" });

    const events = (await eventsOf(soup.id)).filter((event) => event.event_type === "item_voided");
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      reason: "out_of_stock",
      actor_staff_id: staff("cook"),
      payload: { quantity: 1, cancelled_before: 0, cancelled_after: 1, started: false, item_status_before: "queued" },
    });
    expect(events[1]).toMatchObject({
      reason: "kitchen_issue",
      payload: { quantity: 2, cancelled_before: 1, cancelled_after: 3, started: true, item_status_before: "preparing" },
    });
  });

  it("reason is required and must be a known code", async () => {
    const soup = await freshSoup();
    expect((await voidItem("cook", soup.id, 1, null)).code).toBe("GF_INVALID_INPUT");
    expect((await voidItem("cook", soup.id, 1, "because")).code).toBe("GF_INVALID_INPUT");
  });

  it("quantity 0 or above the active quantity is rejected", async () => {
    const order = await waiterOrder([[menu.items.soup, 2]]);
    const soup = order.items[0];
    expect((await voidItem("cook", soup.id, 0)).code).toBe("GF_INVALID_INPUT");
    expect((await voidItem("cook", soup.id, 3)).code).toBe("GF_INVALID_INPUT");
    await voidItem("cook", soup.id, 1);
    expect((await voidItem("cook", soup.id, 2)).code).toBe("GF_INVALID_INPUT");
  });

  it("a stale expected_version is rejected; null skips the check", async () => {
    const soup = await freshSoup(2);
    expect((await voidItem("cook", soup.id, 1, "guest_request", soup.version + 5)).code).toBe("GF_STALE");
    expect((await voidItem("cook", soup.id, 1, "guest_request", null)).code).toBeNull();
  });

  it("waiters may void (also served items); bar staff may void bar items", async () => {
    const order = await waiterOrder([[menu.items.soup, 1], [menu.items.lemonade, 2]]);
    const soup = byMenuItem(order.items, menu.items.soup);
    const lemonade = byMenuItem(order.items, menu.items.lemonade);
    await transition("cook", soup.id, "preparing", 1);
    await transition("cook", soup.id, "ready", 2);
    await transition("waiter", soup.id, "served", 3);
    expect((await voidItem("waiter", soup.id, 1, "guest_request")).code).toBeNull();
    expect((await voidItem("barista", lemonade.id, 1, "wrong_order")).code).toBeNull();
  });

  it("cannot void quantity covered by completed payments; a refunded payment no longer blocks", async () => {
    const order = await waiterOrder([[menu.items.lemonade, 3]]); // 3 × 1000
    const lemonade = order.items[0];
    const [payment] = await sql<{ id: string }[]>`
      insert into public.payments
        (restaurant_id, table_session_id, method, items_gross_huf, total_huf, idempotency_key, created_by_staff_id)
      values (${tenant.restaurantId}, ${order.sessionId}, 'card', 1500, 1500, ${randomUUID()}, ${staff("waiter")})
      returning id
    `;
    await sql`
      insert into public.payment_allocations (restaurant_id, payment_id, order_item_id, amount_huf)
      values (${tenant.restaurantId}, ${payment.id}, ${lemonade.id}, 1500)
    `;

    // open = 3000 - 1500 = 1500 → at most 1 piece (1000) can be voided.
    expect((await voidItem("barista", lemonade.id, 2)).code).toBe("GF_VOID_PAID");
    expect((await voidItem("barista", lemonade.id, 1)).code).toBeNull();
    expect((await voidItem("barista", lemonade.id, 1)).code).toBe("GF_VOID_PAID");

    await sql`
      update public.payments
         set status = 'refunded', refunded_at = now(), refunded_by_staff_id = ${staff("admin")},
             refund_reason = 'teszt visszatérítés'
       where id = ${payment.id}
    `;
    expect((await voidItem("barista", lemonade.id, 2)).code).toBeNull();
    expect((await item(lemonade.id)).item_status).toBe("cancelled");
  });
});

describe("fire_course_tx (single item)", () => {
  it("fires a held item: course_status fired, fired_at set, version bumped, event written", async () => {
    const order = await waiterOrder([[menu.items.soup, 1], [menu.items.steak, 1]]);
    const steak = byMenuItem(order.items, menu.items.steak);
    expect(steak).toMatchObject({ course_status: "held", fired_at: null });

    const result = await fire("cook", steak.id);
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ course_status: "fired", item_status: "queued", version: steak.version + 1 });
    const row = await item(steak.id);
    expect(row.course_status).toBe("fired");
    expect(row.fired_at).not.toBeNull();
    const events = await eventsOf(steak.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: "item_fired", actor_staff_id: staff("cook"), payload: { course: "main" } });

    // Now it moves like any fired item.
    expect((await transition("cook", steak.id, "preparing", row.version)).code).toBeNull();
  });

  it("an already fired item → GF_NOT_HELD; a waiter cannot fire from the KDS", async () => {
    const order = await waiterOrder([[menu.items.soup, 1], [menu.items.cake, 1]]);
    const soup = byMenuItem(order.items, menu.items.soup);
    const cake = byMenuItem(order.items, menu.items.cake);
    expect((await fire("cook", soup.id)).code).toBe("GF_NOT_HELD");
    expect((await fire("waiter", cake.id)).code).toBe("GF_FORBIDDEN");
    expect((await fire("admin", cake.id)).code).toBeNull();
  });
});
