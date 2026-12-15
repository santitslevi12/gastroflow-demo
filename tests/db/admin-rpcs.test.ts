/**
 * Phase 5 step 2 RPCs: admin_overview_stats and delete_modifier_group_tx.
 * Fixtures are inserted directly with fixed timestamps inside a past window,
 * so live data never falls into the range.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDb } from "../helpers/supabase";
import { createTestMenu, openTestSession, type TestMenu } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();

const FROM = "2025-01-10T03:00:00Z";
const TO = "2025-01-11T03:00:00Z";
const INSIDE = (minutes: number) => new Date(Date.parse(FROM) + minutes * 60_000).toISOString();
const BEFORE = "2025-01-10T02:59:59Z";
const AFTER = "2025-01-11T03:00:00Z"; // exclusive end

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let otherMenu: TestMenu;
let ticket = 0;

interface Stats {
  payments: { method: string; count: number; total_huf: number; service_fee_huf: number; tip_huf: number }[];
  sessions: { closed_count: number; paid_total_huf: number };
  stations: { station: string; prep_count: number; prep_avg_seconds: number | null; wait_count: number; wait_avg_seconds: number | null }[];
  top_items: { menu_item_id: string; name_hu: string; quantity: number }[];
  voids: { reason: string; count: number }[];
}

async function stats(restaurantId: string, from = FROM, to = TO): Promise<Stats> {
  const [row] = await sql<{ s: Stats }[]>`select public.admin_overview_stats(${restaurantId}, ${from}, ${to}) as s`;
  return row.s;
}

async function order(
  t: TestTenant,
  sessionId: string,
  createdAt: string,
  status: "active" | "completed" | "rejected" | "pending_approval",
): Promise<string> {
  ticket++;
  const [row] = await sql<{ id: string }[]>`
    insert into public.orders (restaurant_id, table_session_id, ticket_no, source, status, idempotency_key, created_at)
    values (${t.restaurantId}, ${sessionId}, ${ticket}, 'guest', ${status}, ${randomUUID()}, ${createdAt}) returning id
  `;
  return row.id;
}

async function item(
  t: TestTenant,
  orderId: string,
  sessionId: string,
  menuItemId: string,
  name: string,
  values: {
    station?: "kitchen" | "bar";
    quantity?: number;
    cancelled?: number;
    fired?: string | null;
    started?: string | null;
    ready?: string | null;
  } = {},
): Promise<string> {
  const quantity = values.quantity ?? 1;
  const cancelled = values.cancelled ?? 0;
  const fired = values.fired === undefined ? FROM : values.fired;
  const [row] = await sql<{ id: string }[]>`
    insert into public.order_items (
      restaurant_id, order_id, table_session_id, menu_item_id, name_hu_snapshot, station, course, course_status,
      fired_at, item_status, quantity, cancelled_quantity, unit_price_huf, vat_rate, started_at, ready_at
    ) values (
      ${t.restaurantId}, ${orderId}, ${sessionId}, ${menuItemId}, ${name}, ${values.station ?? "kitchen"}, 'main',
      ${fired ? "fired" : "held"}, ${fired}, ${cancelled === quantity ? "cancelled" : values.ready ? "ready" : "queued"},
      ${quantity}, ${cancelled}, 1000, 5, ${values.started ?? null}, ${values.ready ?? null}
    ) returning id
  `;
  return row.id;
}

async function payment(
  t: TestTenant,
  sessionId: string,
  createdAt: string,
  values: { method: "cash" | "card" | "szep_card"; items: number; fee?: number; tip?: number; refunded?: boolean },
): Promise<void> {
  const fee = values.fee ?? 0;
  const tip = values.tip ?? 0;
  const staffId = Object.values(t.staff)[0].id;
  await sql`
    insert into public.payments (
      restaurant_id, table_session_id, method, status, items_gross_huf, service_fee_huf, tip_huf, total_huf,
      idempotency_key, created_by_staff_id, created_at, refunded_at, refunded_by_staff_id, refund_reason
    ) values (
      ${t.restaurantId}, ${sessionId}, ${values.method}, ${values.refunded ? "refunded" : "completed"}, ${values.items},
      ${fee}, ${tip}, ${values.items + fee + tip}, ${randomUUID()}, ${staffId}, ${createdAt},
      ${values.refunded ? createdAt : null}, ${values.refunded ? staffId : null}, ${values.refunded ? "other" : null}
    )
  `;
}

async function voidEvent(t: TestTenant, sessionId: string, reason: string, createdAt: string): Promise<void> {
  await sql`
    insert into public.order_events (restaurant_id, table_session_id, actor_type, event_type, reason, created_at)
    values (${t.restaurantId}, ${sessionId}, 'system', 'item_voided', ${reason}, ${createdAt})
  `;
}

beforeAll(async () => {
  tenant = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 3 });
  other = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  otherMenu = await createTestMenu(sql, other.restaurantId);

  // Session A: closed inside the window, two completed payments + one refunded.
  const a = await openTestSession(sql, tenant.restaurantId, tenant.tables[0].id);
  // Session B: still open.
  const b = await openTestSession(sql, tenant.restaurantId, tenant.tables[1].id);

  const o1 = await order(tenant, a, INSIDE(10), "completed");
  // kitchen: prep 600 s / wait 900 s, and prep 1200 s / wait 1500 s → avg prep 900, wait 1200
  await item(tenant, o1, a, menu.items.steak, "Steak", { quantity: 3, fired: INSIDE(10), started: INSIDE(15), ready: INSIDE(25) });
  await item(tenant, o1, a, menu.items.soup, "Leves", { quantity: 2, fired: INSIDE(10), started: INSIDE(15), ready: INSIDE(35) });
  // bar: no started_at (moved straight to ready by admin?) → wait only, 300 s
  await item(tenant, o1, a, menu.items.lemonade, "Limonádé", { station: "bar", quantity: 4, fired: INSIDE(10), ready: INSIDE(15) });
  // Partly voided: counts 2 of 5 toward the top items.
  await item(tenant, o1, a, menu.items.cake, "Torta", { quantity: 5, cancelled: 3 });
  // Fully voided item with a ready_at: excluded from station times.
  await item(tenant, o1, a, menu.items.pork, "Rántott", { quantity: 1, cancelled: 1, started: INSIDE(15), ready: INSIDE(200) });

  // Rejected and pending orders never count toward top items.
  const rejected = await order(tenant, b, INSIDE(20), "rejected");
  await item(tenant, rejected, b, menu.items.beer, "Sör", { quantity: 9, cancelled: 9 });
  const pending = await order(tenant, b, INSIDE(20), "pending_approval");
  await item(tenant, pending, b, menu.items.beer, "Sör", { quantity: 9 });
  // Outside the window (before / at exclusive end).
  const early = await order(tenant, b, BEFORE, "active");
  await item(tenant, early, b, menu.items.steak, "Steak", { quantity: 50, started: BEFORE, ready: BEFORE });
  const late = await order(tenant, b, AFTER, "active");
  await item(tenant, late, b, menu.items.steak, "Steak", { quantity: 50, started: AFTER, ready: AFTER });

  await payment(tenant, a, INSIDE(60), { method: "card", items: 10_000, fee: 1_000, tip: 500 });
  await payment(tenant, a, INSIDE(61), { method: "cash", items: 2_000, fee: 200 });
  await payment(tenant, a, INSIDE(62), { method: "card", items: 99_000, refunded: true });
  await payment(tenant, b, BEFORE, { method: "szep_card", items: 77_000 });
  await payment(tenant, b, AFTER, { method: "szep_card", items: 77_000 });
  await sql`update public.table_sessions set status = 'closed', closed_at = ${INSIDE(70)} where id = ${a}`;

  await voidEvent(tenant, a, "out_of_stock", INSIDE(30));
  await voidEvent(tenant, a, "out_of_stock", INSIDE(31));
  await voidEvent(tenant, a, "guest_request", INSIDE(32));
  await voidEvent(tenant, b, "wrong_order", BEFORE);

  // The other tenant has activity in the same window; it must never show up.
  const x = await openTestSession(sql, other.restaurantId, other.tables[0].id);
  const ox = await order(other, x, INSIDE(5), "active");
  await item(other, ox, x, otherMenu.items.steak, "Idegen steak", { quantity: 40, started: INSIDE(5), ready: INSIDE(6) });
  await payment(other, x, INSIDE(5), { method: "card", items: 55_555 });
  await voidEvent(other, x, "kitchen_issue", INSIDE(5));
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("admin_overview_stats", () => {
  it("revenue by method counts completed payments in [from, to) only (refunds excluded)", async () => {
    const result = await stats(tenant.restaurantId);
    expect(result.payments).toEqual([
      { method: "card", count: 1, total_huf: 11_500, service_fee_huf: 1_000, tip_huf: 500 },
      { method: "cash", count: 1, total_huf: 2_200, service_fee_huf: 200, tip_huf: 0 },
    ]);
  });

  it("closed sessions and their completed payment total", async () => {
    expect((await stats(tenant.restaurantId)).sessions).toEqual({ closed_count: 1, paid_total_huf: 13_700 });
  });

  it("average prep (started → ready) and wait (fired → ready) per station, cancelled items excluded", async () => {
    expect((await stats(tenant.restaurantId)).stations).toEqual([
      { station: "bar", prep_count: 0, prep_avg_seconds: null, wait_count: 1, wait_avg_seconds: 300 },
      { station: "kitchen", prep_count: 2, prep_avg_seconds: 900, wait_count: 2, wait_avg_seconds: 1200 },
    ]);
  });

  it("top items by active quantity, rejected/pending orders and out-of-range orders excluded", async () => {
    expect((await stats(tenant.restaurantId)).top_items.map((row) => [row.name_hu, row.quantity])).toEqual([
      ["Limonádé", 4],
      ["Steak", 3],
      ["Leves", 2],
      ["Torta", 2],
    ]);
  });

  it("voids by reason from item_voided events in range", async () => {
    expect((await stats(tenant.restaurantId)).voids).toEqual([
      { reason: "out_of_stock", count: 2 },
      { reason: "guest_request", count: 1 },
    ]);
  });

  it("an empty range returns empty sections, and the other tenant sees only its own rows", async () => {
    const empty = await stats(tenant.restaurantId, "2024-01-01T00:00:00Z", "2024-01-02T00:00:00Z");
    expect(empty).toEqual({
      payments: [],
      sessions: { closed_count: 0, paid_total_huf: 0 },
      stations: [],
      top_items: [],
      voids: [],
    });
    const foreign = await stats(other.restaurantId);
    expect(foreign.payments).toEqual([{ method: "card", count: 1, total_huf: 55_555, service_fee_huf: 0, tip_huf: 0 }]);
    expect(foreign.top_items.map((row) => row.name_hu)).toEqual(["Idegen steak"]);
    expect(foreign.voids).toEqual([{ reason: "kitchen_issue", count: 1 }]);
  });

  it("rejects inverted or oversized ranges", async () => {
    await expect(stats(tenant.restaurantId, TO, FROM)).rejects.toThrow(/GF_INVALID_INPUT/);
    await expect(stats(tenant.restaurantId, "2025-01-01T00:00:00Z", "2025-03-01T00:00:00Z")).rejects.toThrow(/GF_INVALID_INPUT/);
  });
});

describe("delete_modifier_group_tx", () => {
  async function groupWithOptions(t: TestTenant, itemId: string): Promise<string> {
    const [group] = await sql<{ id: string }[]>`
      insert into public.modifier_groups (restaurant_id, menu_item_id, name_hu) values (${t.restaurantId}, ${itemId}, 'Köret') returning id
    `;
    await sql`
      insert into public.modifier_options (restaurant_id, group_id, label_hu)
      values (${t.restaurantId}, ${group.id}, 'Galuska'), (${t.restaurantId}, ${group.id}, 'Rizs')
    `;
    return group.id;
  }

  async function counts(groupId: string): Promise<[number, number]> {
    const [g] = await sql<{ n: number }[]>`select count(*)::int as n from public.modifier_groups where id = ${groupId}`;
    const [o] = await sql<{ n: number }[]>`select count(*)::int as n from public.modifier_options where group_id = ${groupId}`;
    return [g.n, o.n];
  }

  it("deletes the options and the group together", async () => {
    const groupId = await groupWithOptions(tenant, menu.items.steak);
    const [row] = await sql<{ r: { group_id: string; deleted_options: number } }[]>`
      select public.delete_modifier_group_tx(${tenant.restaurantId}, ${groupId}) as r
    `;
    expect(row.r).toEqual({ group_id: groupId, deleted_options: 2 });
    expect(await counts(groupId)).toEqual([0, 0]);
  });

  it("another tenant's id → GF_NOT_FOUND and nothing is deleted", async () => {
    const groupId = await groupWithOptions(other, otherMenu.items.steak);
    await expect(sql`select public.delete_modifier_group_tx(${tenant.restaurantId}, ${groupId})`).rejects.toThrow(/GF_NOT_FOUND/);
    expect(await counts(groupId)).toEqual([1, 2]);
  });

  it("a failure after the options were deleted rolls back both (group and options stay intact)", async () => {
    const groupId = await groupWithOptions(tenant, menu.items.steak);
    // Inject a failure on the group DELETE (which runs after the options DELETE)
    // in a transaction that is rolled back afterwards, so nothing leaks.
    await sql
      .begin(async (tx) => {
        await tx`
          create function public.gf_test_fail_group_delete() returns trigger language plpgsql
          set search_path = public, pg_temp as $$
          begin raise exception 'GF_TEST_INJECTED: group delete fails'; end; $$
        `;
        await tx`
          create trigger gf_test_fail_group_delete before delete on public.modifier_groups
          for each row execute function public.gf_test_fail_group_delete()
        `;
        await tx`savepoint before_call`;
        await expect(tx`select public.delete_modifier_group_tx(${tenant.restaurantId}, ${groupId})`).rejects.toThrow(
          /GF_TEST_INJECTED/,
        );
        await tx`rollback to savepoint before_call`;
        const [g] = await tx<{ n: number }[]>`select count(*)::int as n from public.modifier_groups where id = ${groupId}`;
        const [o] = await tx<{ n: number }[]>`select count(*)::int as n from public.modifier_options where group_id = ${groupId}`;
        expect([g.n, o.n]).toEqual([1, 2]);
        throw new Error("rollback test scaffolding");
      })
      .catch((error: unknown) => {
        if (!(error instanceof Error) || error.message !== "rollback test scaffolding") throw error;
      });
    expect(await counts(groupId)).toEqual([1, 2]);
    const [trigger] = await sql`select 1 from pg_trigger where tgname = 'gf_test_fail_group_delete'`;
    expect(trigger).toBeUndefined();
  });
});
