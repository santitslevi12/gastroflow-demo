/**
 * create_order_tx (migration 0003, CLAUDE.md §4, §5.1, §5.3, §5.7, §3.6):
 * idempotency, DB-side pricing and snapshots, availability, modifier rules,
 * coursing defaults, order status by ordering mode, ticket numbers, events,
 * session/QR/guest-session checks, and the guest-session invalidation trigger.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDb, secretClient } from "../helpers/supabase";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";
import {
  closeTestSession,
  createTestMenu,
  insertGuestSession,
  openTestSession,
  type TestMenu,
} from "../helpers/menu";

const sql = connectDb();
const client = secretClient();

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let otherMenu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { waiter: ["waiter", "5823"], cook: ["kitchen", "7391"] },
    tables: 60,
  });
  other = await createTestTenant(sql, { tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  otherMenu = await createTestMenu(sql, other.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

interface Line {
  menu_item_id: string;
  quantity: number;
  option_ids?: string[];
  note?: string | null;
  [extra: string]: unknown;
}

interface TxResult {
  order_id: string;
  ticket_no: number;
  status: string;
  created: boolean;
  stations: string[];
}

/** A fresh open, QR-enabled session on its own table plus a guest session. */
async function freshSession(options: { qr?: boolean; status?: "open" | "paying" } = {}) {
  const table = tenant.tables[tableIndex++];
  const sessionId = await openTestSession(sql, tenant.restaurantId, table.id, options);
  const guestSessionId = await insertGuestSession(sql, tenant.restaurantId, sessionId);
  return { tableId: table.id, sessionId, guestSessionId };
}

async function call(params: {
  sessionId: string;
  guestSessionId?: string | null;
  source?: "guest" | "waiter";
  staffId?: string | null;
  key?: string;
  items: Line[];
  mainAfterStarter?: boolean | null;
  dessertNow?: boolean | null;
  restaurantId?: string;
}): Promise<{ data: TxResult | null; code: string | null }> {
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: params.restaurantId ?? tenant.restaurantId,
    p_table_session_id: params.sessionId,
    p_source: params.source ?? "guest",
    p_staff_id: params.staffId ?? null,
    p_guest_session_id: params.guestSessionId ?? null,
    p_idempotency_key: params.key ?? randomUUID(),
    p_items: params.items,
    p_main_after_starter: params.mainAfterStarter ?? true,
    p_dessert_now: params.dessertNow ?? false,
  });
  if (error) return { data: null, code: /GF_[A-Z_]+/.exec(error.message)?.[0] ?? error.message };
  return { data: data as TxResult, code: null };
}

async function setMode(mode: "pin_required" | "waiter_approval") {
  await sql`update public.restaurants set ordering_mode = ${mode} where id = ${tenant.restaurantId}`;
}

async function itemsOf(orderId: string) {
  return sql<
    {
      menu_item_id: string;
      name_hu_snapshot: string;
      name_en_snapshot: string | null;
      station: string;
      course: string;
      course_status: string;
      fired_at: Date | null;
      quantity: number;
      unit_price_huf: number;
      vat_rate: number;
      modifiers_snapshot: { option_id: string; label_hu: string; price_delta_huf: number }[];
      allergens_snapshot: string[];
      note: string | null;
    }[]
  >`select * from public.order_items where order_id = ${orderId} order by created_at, id`;
}

async function orderCount(sessionId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from public.orders where table_session_id = ${sessionId}
  `;
  return row.n;
}

describe("status, ticket numbers and events", () => {
  it("guest order in waiter_approval mode is pending_approval; ticket numbers increase per restaurant", async () => {
    await setMode("waiter_approval");
    const s = await freshSession();
    const first = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    const second = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.cake, quantity: 1 }] });
    expect(first.code).toBeNull();
    expect(first.data).toMatchObject({ status: "pending_approval", created: true });
    expect(second.data!.ticket_no).toBe(first.data!.ticket_no + 1);

    const events = await sql<{ event_type: string; actor_type: string; payload: Record<string, unknown> }[]>`
      select event_type, actor_type, payload from public.order_events where order_id = ${first.data!.order_id}
    `;
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ event_type: "order_created", actor_type: "guest" });
    expect(events[0].payload).toMatchObject({ source: "guest", status: "pending_approval", line_count: 1, guest_session_id: s.guestSessionId });
  });

  it("guest order in pin_required mode is active", async () => {
    await setMode("pin_required");
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.lemonade, quantity: 2 }] });
    expect(result.data).toMatchObject({ status: "active", stations: ["bar"] });
    await setMode("waiter_approval");
  });

  it("waiter order is active, records the staff user, and works without QR ordering", async () => {
    const s = await freshSession({ qr: false });
    const result = await call({
      sessionId: s.sessionId,
      source: "waiter",
      staffId: tenant.staff.waiter.id,
      items: [{ menu_item_id: menu.items.soup, quantity: 1 }, { menu_item_id: menu.items.lemonade, quantity: 1 }],
    });
    expect(result.data).toMatchObject({ status: "active", stations: ["bar", "kitchen"] });
    const [order] = await sql<{ created_by_staff_id: string; source: string }[]>`
      select created_by_staff_id, source from public.orders where id = ${result.data!.order_id}
    `;
    expect(order).toEqual({ created_by_staff_id: tenant.staff.waiter.id, source: "waiter" });
    const [event] = await sql<{ actor_type: string; actor_staff_id: string }[]>`
      select actor_type, actor_staff_id from public.order_events where order_id = ${result.data!.order_id}
    `;
    expect(event).toEqual({ actor_type: "staff", actor_staff_id: tenant.staff.waiter.id });
  });

  it("rejects a kitchen user as waiter-order creator", async () => {
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, source: "waiter", staffId: tenant.staff.cook.id, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    expect(result.code).toBe("GF_STAFF_INVALID");
  });
});

describe("idempotency", () => {
  it("same key twice → one order, the second call returns it with created = false", async () => {
    const s = await freshSession();
    const key = randomUUID();
    const items = [{ menu_item_id: menu.items.soup, quantity: 2 }];
    const first = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, key, items });
    const second = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, key, items });
    expect(first.data!.created).toBe(true);
    expect(second.data).toMatchObject({ order_id: first.data!.order_id, ticket_no: first.data!.ticket_no, created: false });
    expect(await orderCount(s.sessionId)).toBe(1);
  });

  it("concurrent submits with the same key create exactly one order", async () => {
    const s = await freshSession();
    const key = randomUUID();
    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, key, items: [{ menu_item_id: menu.items.cake, quantity: 1 }] }),
      ),
    );
    expect(results.every((result) => result.code === null)).toBe(true);
    expect(new Set(results.map((result) => result.data!.order_id)).size).toBe(1);
    expect(results.filter((result) => result.data!.created)).toHaveLength(1);
    expect(await orderCount(s.sessionId)).toBe(1);
  });

  it("the same key for another session is a conflict", async () => {
    const a = await freshSession();
    const b = await freshSession();
    const key = randomUUID();
    await call({ sessionId: a.sessionId, guestSessionId: a.guestSessionId, key, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    const result = await call({ sessionId: b.sessionId, guestSessionId: b.guestSessionId, key, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    expect(result.code).toBe("GF_IDEMPOTENCY_CONFLICT");
  });
});

describe("pricing and snapshots come from the database", () => {
  it("ignores client price fields: unit price = base + selected option deltas", async () => {
    const s = await freshSession();
    const result = await call({
      sessionId: s.sessionId,
      guestSessionId: s.guestSessionId,
      items: [
        {
          menu_item_id: menu.items.pork,
          quantity: 2,
          option_ids: [menu.options.salad, menu.options.tartar],
          note: "  hagyma nélkül  ",
          unit_price_huf: 1,
          price_huf: 1,
          vat_rate: 27,
          name_hu: "Hamis",
          station: "bar",
        },
      ],
    });
    expect(result.code).toBeNull();
    const [item] = await itemsOf(result.data!.order_id);
    expect(item.unit_price_huf).toBe(4000 + 300 + 450);
    expect(item.vat_rate).toBe(5);
    expect(item.name_hu_snapshot).toBe("Rántott szelet");
    expect(item.name_en_snapshot).toBe("Rántott szelet EN");
    expect(item.station).toBe("kitchen");
    expect(item.quantity).toBe(2);
    expect(item.note).toBe("hagyma nélkül");
    expect(item.allergens_snapshot).toEqual(["eggs", "gluten", "mustard"]);
    expect(item.modifiers_snapshot.map((modifier) => modifier.option_id)).toEqual([menu.options.salad, menu.options.tartar]);
    expect(item.modifiers_snapshot[0]).toMatchObject({ label_hu: "Saláta", price_delta_huf: 300 });
  });

  it("applies negative deltas and keeps the item's VAT rate", async () => {
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.beer, quantity: 1, option_ids: [menu.options.small] }] });
    const [item] = await itemsOf(result.data!.order_id);
    expect(item.unit_price_huf).toBe(900);
    expect(item.vat_rate).toBe(27);
  });
});

describe("validation (nothing is written on failure)", () => {
  const cases: [string, () => Line[], string][] = [
    ["unavailable item", () => [{ menu_item_id: menu.items.soldOut, quantity: 1 }], "GF_ITEM_UNAVAILABLE"],
    ["inactive item", () => [{ menu_item_id: menu.items.retired, quantity: 1 }], "GF_ITEM_NOT_FOUND"],
    ["another tenant's item", () => [{ menu_item_id: otherMenu.items.soup, quantity: 1 }], "GF_ITEM_NOT_FOUND"],
    ["unavailable option", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [menu.options.rice] }], "GF_OPTION_UNAVAILABLE"],
    ["option of another item", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [menu.options.fries, menu.options.small] }], "GF_OPTION_INVALID"],
    ["another tenant's option", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [otherMenu.options.fries] }], "GF_OPTION_INVALID"],
    ["missing required option", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [] }], "GF_MODIFIER_SELECTION"],
    ["too many in a max-1 group", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [menu.options.fries, menu.options.salad] }], "GF_MODIFIER_SELECTION"],
    ["duplicate option", () => [{ menu_item_id: menu.items.pork, quantity: 1, option_ids: [menu.options.fries, menu.options.fries] }], "GF_INVALID_INPUT"],
    ["quantity 0", () => [{ menu_item_id: menu.items.soup, quantity: 0 }], "GF_INVALID_INPUT"],
    ["quantity 100", () => [{ menu_item_id: menu.items.soup, quantity: 100 }], "GF_INVALID_INPUT"],
    ["fractional quantity", () => [{ menu_item_id: menu.items.soup, quantity: 1.5 }], "GF_INVALID_INPUT"],
    ["note over 140 chars", () => [{ menu_item_id: menu.items.soup, quantity: 1, note: "x".repeat(141) }], "GF_INVALID_INPUT"],
    ["malformed uuid", () => [{ menu_item_id: "not-a-uuid", quantity: 1 }], "GF_INVALID_INPUT"],
    ["empty cart", () => [], "GF_INVALID_INPUT"],
  ];

  it.each(cases)("rejects %s", async (_name, items, code) => {
    const s = await freshSession();
    const bad = items();
    // A valid line goes first, so the test also proves the whole order rolls back.
    const lines = bad.length === 0 ? [] : [{ menu_item_id: menu.items.soup, quantity: 1 }, ...bad];
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: lines });
    expect(result.code).toBe(code);
    expect(await orderCount(s.sessionId)).toBe(0);
  });

  it("rejects an order for another tenant's session", async () => {
    const s = await freshSession();
    const result = await call({ restaurantId: other.restaurantId, sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: otherMenu.items.soup, quantity: 1 }] });
    expect(result.code).toBe("GF_SESSION_NOT_FOUND");
  });
});

describe("session, QR and guest-session checks", () => {
  it("rejects guest orders when QR ordering is off", async () => {
    const s = await freshSession({ qr: false });
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    expect(result.code).toBe("GF_QR_DISABLED");
  });

  it("rejects orders on paying and closed sessions", async () => {
    const paying = await freshSession({ status: "paying" });
    expect((await call({ sessionId: paying.sessionId, guestSessionId: paying.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] })).code).toBe("GF_SESSION_NOT_OPEN");
    const closed = await freshSession();
    await closeTestSession(sql, closed.sessionId);
    expect((await call({ sessionId: closed.sessionId, source: "waiter", staffId: tenant.staff.waiter.id, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] })).code).toBe("GF_SESSION_NOT_OPEN");
  });

  it("rejects a guest session of another table session, and an expired one", async () => {
    const a = await freshSession();
    const b = await freshSession();
    expect((await call({ sessionId: a.sessionId, guestSessionId: b.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] })).code).toBe("GF_GUEST_SESSION_INVALID");
    const expired = await insertGuestSession(sql, tenant.restaurantId, a.sessionId, -60);
    expect((await call({ sessionId: a.sessionId, guestSessionId: expired, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] })).code).toBe("GF_GUEST_SESSION_INVALID");
  });
});

describe("coursing defaults (CLAUDE.md §5.3)", () => {
  async function courses(orderId: string) {
    const rows = await itemsOf(orderId);
    return Object.fromEntries(rows.map((row) => [row.course, { status: row.course_status, fired: row.fired_at !== null }]));
  }

  it("drink and starter fire immediately; a main with no pending starter fires", async () => {
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.lemonade, quantity: 1 }, { menu_item_id: menu.items.steak, quantity: 1 }] });
    expect(await courses(result.data!.order_id)).toEqual({
      drink: { status: "fired", fired: true },
      main: { status: "fired", fired: true },
    });
  });

  it("a starter in the cart holds the main", async () => {
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }, { menu_item_id: menu.items.steak, quantity: 1 }] });
    expect(await courses(result.data!.order_id)).toEqual({
      starter: { status: "fired", fired: true },
      main: { status: "held", fired: false },
    });
  });

  it("the toggle off fires the main even with a starter in the cart", async () => {
    const s = await freshSession();
    const result = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, mainAfterStarter: false, items: [{ menu_item_id: menu.items.soup, quantity: 1 }, { menu_item_id: menu.items.steak, quantity: 1 }] });
    expect((await courses(result.data!.order_id)).main).toEqual({ status: "fired", fired: true });
  });

  it("an unserved starter already in the session holds a later main", async () => {
    const s = await freshSession();
    await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    const later = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.steak, quantity: 1 }] });
    expect((await courses(later.data!.order_id)).main).toEqual({ status: "held", fired: false });
  });

  it("a served starter, or one in a rejected order, no longer holds the main", async () => {
    const s = await freshSession();
    const served = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    await sql`update public.order_items set item_status = 'served', served_at = now() where order_id = ${served.data!.order_id}`;
    const afterServed = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.steak, quantity: 1 }] });
    expect((await courses(afterServed.data!.order_id)).main.status).toBe("fired");

    const t = await freshSession();
    const rejected = await call({ sessionId: t.sessionId, guestSessionId: t.guestSessionId, items: [{ menu_item_id: menu.items.soup, quantity: 1 }] });
    await sql`update public.orders set status = 'rejected' where id = ${rejected.data!.order_id}`;
    const afterRejected = await call({ sessionId: t.sessionId, guestSessionId: t.guestSessionId, items: [{ menu_item_id: menu.items.steak, quantity: 1 }] });
    expect((await courses(afterRejected.data!.order_id)).main.status).toBe("fired");
  });

  it("dessert is held by default and fires with the 'Desszert azonnal indulhat' toggle", async () => {
    const s = await freshSession();
    const held = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, items: [{ menu_item_id: menu.items.cake, quantity: 1 }] });
    expect((await courses(held.data!.order_id)).dessert).toEqual({ status: "held", fired: false });
    expect(held.data!.stations).toEqual([]);
    const now = await call({ sessionId: s.sessionId, guestSessionId: s.guestSessionId, dessertNow: true, items: [{ menu_item_id: menu.items.cake, quantity: 1 }] });
    expect((await courses(now.data!.order_id)).dessert).toEqual({ status: "fired", fired: true });
  });
});

describe("guest-session invalidation trigger", () => {
  async function guestCount(sessionId: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`
      select count(*)::int as n from public.guest_sessions where table_session_id = ${sessionId}
    `;
    return row.n;
  }

  it("switching QR ordering off deletes the session's guest sessions", async () => {
    const s = await freshSession();
    await insertGuestSession(sql, tenant.restaurantId, s.sessionId);
    expect(await guestCount(s.sessionId)).toBe(2);
    await sql`update public.table_sessions set session_pin = '1357' where id = ${s.sessionId}`;
    expect(await guestCount(s.sessionId)).toBe(2);
    await sql`update public.table_sessions set qr_ordering_enabled = false where id = ${s.sessionId}`;
    expect(await guestCount(s.sessionId)).toBe(0);
  });

  it("closing the session deletes its guest sessions; other sessions keep theirs", async () => {
    const a = await freshSession();
    const b = await freshSession();
    await closeTestSession(sql, a.sessionId);
    expect(await guestCount(a.sessionId)).toBe(0);
    expect(await guestCount(b.sessionId)).toBe(1);
  });
});
