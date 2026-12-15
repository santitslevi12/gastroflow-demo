/**
 * Demo reset (migration 0009) and the append-only guarantee for order_events.
 * The reset may purge a tenant's events only through the narrow, documented
 * path (transaction-local gastroflow.demo_purge = restaurant id AND is_demo);
 * production tenants stay fully append-only.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MENU, STAFF, TABLES } from "@/lib/demo/korzo-seed";
import { buildKorzoSeed } from "@/lib/services/demo";
import { connectDb } from "../helpers/supabase";
import { createTestMenu, openTestSession } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();

let demo: TestTenant;
let prod: TestTenant;
let liveTokenHash = "";
let originalTable1Token = "";

async function count(table: string, restaurantId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(`public.${table}`)} where restaurant_id = ${restaurantId}`;
  return row.n;
}

/** A session with an order, item, payment + allocation, service call, guest session and events. */
async function addActivity(tenant: TestTenant, tableIndex = 0): Promise<string> {
  const menu = await createTestMenu(sql, tenant.restaurantId);
  const staffId = Object.values(tenant.staff)[0].id;
  const sessionId = await openTestSession(sql, tenant.restaurantId, tenant.tables[tableIndex].id);
  const [order] = await sql<{ id: string }[]>`
    insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id, status, idempotency_key)
    values (${tenant.restaurantId}, ${sessionId}, ${Math.floor(Math.random() * 1e6) + 1}, 'waiter', ${staffId}, 'active', ${randomUUID()})
    returning id
  `;
  const [item] = await sql<{ id: string }[]>`
    insert into public.order_items (restaurant_id, order_id, table_session_id, menu_item_id, name_hu_snapshot, station, course,
                                    course_status, fired_at, quantity, unit_price_huf, vat_rate)
    values (${tenant.restaurantId}, ${order.id}, ${sessionId}, ${menu.items.steak}, 'Steak', 'kitchen', 'main', 'fired', now(), 1, 1000, 5)
    returning id
  `;
  const [payment] = await sql<{ id: string }[]>`
    insert into public.payments (restaurant_id, table_session_id, method, items_gross_huf, total_huf, idempotency_key, created_by_staff_id)
    values (${tenant.restaurantId}, ${sessionId}, 'card', 1000, 1000, ${randomUUID()}, ${staffId}) returning id
  `;
  await sql`
    insert into public.payment_allocations (restaurant_id, payment_id, order_item_id, amount_huf)
    values (${tenant.restaurantId}, ${payment.id}, ${item.id}, 1000)
  `;
  await sql`
    insert into public.service_calls (restaurant_id, table_id, table_session_id, reason)
    values (${tenant.restaurantId}, ${tenant.tables[tableIndex].id}, ${sessionId}, 'bill')
  `;
  await sql`
    insert into public.guest_sessions (restaurant_id, table_session_id, token_hash, expires_at)
    values (${tenant.restaurantId}, ${sessionId}, ${randomUUID().replace(/-/g, "")}, now() + interval '1 hour')
  `;
  await sql`
    insert into public.order_events (restaurant_id, order_id, table_session_id, actor_type, actor_staff_id, event_type)
    values (${tenant.restaurantId}, ${order.id}, ${sessionId}, 'staff', ${staffId}, 'order_created'),
           (${tenant.restaurantId}, null, ${sessionId}, 'staff', ${staffId}, 'session_opened')
  `;
  return sessionId;
}

async function staffSession(restaurantId: string, staffId: string, state: "live" | "revoked" | "expired"): Promise<string> {
  const hash = randomUUID().replace(/-/g, "") + randomUUID().replace(/-/g, "");
  await sql`
    insert into public.staff_sessions (restaurant_id, staff_id, token_hash, expires_at, revoked_at)
    values (${restaurantId}, ${staffId}, ${hash},
            ${state === "expired" ? sql`now() - interval '1 minute'` : sql`now() + interval '1 hour'`},
            ${state === "revoked" ? sql`now()` : null})
  `;
  return hash;
}

/** Runs `body` in a transaction that is always rolled back. */
async function inRolledBackTx(body: (tx: typeof sql) => Promise<void>): Promise<void> {
  const ROLLBACK = "gf-test-rollback";
  await sql
    .begin(async (tx) => {
      await body(tx as unknown as typeof sql);
      throw new Error(ROLLBACK);
    })
    .catch((error: unknown) => {
      if (!(error instanceof Error) || error.message !== ROLLBACK) throw error;
    });
}

beforeAll(async () => {
  demo = await createTestTenant(sql, { staff: { admin: ["admin", "5193"], extra: ["waiter", "6284"] }, tables: 9, isDemo: true });
  prod = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 2 });
  await addActivity(demo);
  await addActivity(prod);
  originalTable1Token = demo.tables[0].qrToken;

  // Seed staff exist with a live login before the reset (reset must keep it).
  const seed = await buildKorzoSeed(demo.restaurantId);
  const seedAdmin = seed.staff.find((member) => member.role === "admin")!;
  await sql`
    insert into public.staff_users (id, restaurant_id, name, role, pin_hash)
    values (${seedAdmin.id}, ${demo.restaurantId}, 'Régi név', 'admin', ${seedAdmin.pin_hash})
  `;
  liveTokenHash = await staffSession(demo.restaurantId, seedAdmin.id, "live");
  await staffSession(demo.restaurantId, seedAdmin.id, "revoked");
  await staffSession(demo.restaurantId, seedAdmin.id, "expired");
  await staffSession(demo.restaurantId, demo.staff.extra.id, "live");
  await sql`update public.restaurants set service_fee_pct = 3, ordering_mode = 'pin_required', kds_warn_minutes = 5 where id = ${demo.restaurantId}`;
});

afterAll(async () => {
  await deleteTestTenants(sql, [demo, prod].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("order_events purge path (trigger matrix)", () => {
  it("production tenant: DELETE fails even with the purge flag set to its own id", async () => {
    await inRolledBackTx(async (tx) => {
      await tx`select set_config('gastroflow.demo_purge', ${prod.restaurantId}, true)`;
      await expect(tx`delete from public.order_events where restaurant_id = ${prod.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
    });
    expect(await count("order_events", prod.restaurantId)).toBe(2);
  });

  it("demo tenant without the flag: DELETE fails", async () => {
    await expect(sql`delete from public.order_events where restaurant_id = ${demo.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
    expect(await count("order_events", demo.restaurantId)).toBe(2);
  });

  it("demo tenant with the flag set to ANOTHER tenant's id: DELETE fails", async () => {
    await inRolledBackTx(async (tx) => {
      await tx`select set_config('gastroflow.demo_purge', ${prod.restaurantId}, true)`;
      await expect(tx`delete from public.order_events where restaurant_id = ${demo.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
    });
    expect(await count("order_events", demo.restaurantId)).toBe(2);
  });

  it("demo tenant with its own flag: DELETE passes the trigger; UPDATE and TRUNCATE still fail", async () => {
    await inRolledBackTx(async (tx) => {
      await tx`select set_config('gastroflow.demo_purge', ${demo.restaurantId}, true)`;
      await tx`savepoint s1`;
      await expect(tx`update public.order_events set reason = 'x' where restaurant_id = ${demo.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
      await tx`rollback to savepoint s1`;
      await expect(tx`truncate public.order_events`).rejects.toThrow(/GF_APPEND_ONLY/);
      await tx`rollback to savepoint s1`;
      const deleted = await tx`delete from public.order_events where restaurant_id = ${demo.restaurantId} returning id`;
      expect(deleted).toHaveLength(2);
      // The flag never widens to another tenant inside the same transaction.
      await expect(tx`delete from public.order_events where restaurant_id = ${prod.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
    });
    expect(await count("order_events", demo.restaurantId)).toBe(2);
  });

  it("the flag is transaction-local: a later statement on the same connection sees it unset", async () => {
    await sql.begin(async (tx) => {
      await tx`select set_config('gastroflow.demo_purge', ${demo.restaurantId}, true)`;
    });
    const [row] = await sql<{ v: string | null }[]>`select current_setting('gastroflow.demo_purge', true) as v`;
    expect(row.v ?? "").toBe("");
    await expect(sql`delete from public.order_events where restaurant_id = ${demo.restaurantId}`).rejects.toThrow(/GF_APPEND_ONLY/);
  });

  it("deleting a whole (non-demo) restaurant still cascades through its events", async () => {
    const throwaway = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 1 });
    await addActivity(throwaway);
    expect(await count("order_events", throwaway.restaurantId)).toBe(2);
    await sql`delete from public.restaurants where id = ${throwaway.restaurantId}`;
    expect(await count("order_events", throwaway.restaurantId)).toBe(0);
  });
});

describe("reset_demo_tenant_tx", () => {
  it("refuses a production tenant (GF_NOT_DEMO) and leaves its data intact", async () => {
    const before = await Promise.all(["orders", "payments", "order_events", "table_sessions"].map((table) => count(table, prod.restaurantId)));
    await expect(
      sql`select public.reset_demo_tenant_tx(${prod.restaurantId}, ${sql.json((await buildKorzoSeed(prod.restaurantId)) as never)})`,
    ).rejects.toThrow(/GF_NOT_DEMO/);
    const after = await Promise.all(["orders", "payments", "order_events", "table_sessions"].map((table) => count(table, prod.restaurantId)));
    expect(after).toEqual(before);
  });

  it("purges the demo tenant, restores the seed, keeps live staff logins and opens Table 1 with QR ordering", async () => {
    const seed = await buildKorzoSeed(demo.restaurantId);
    const [result] = await sql<{ r: { table_session_id: string } }[]>`
      select public.reset_demo_tenant_tx(${demo.restaurantId}, ${sql.json(seed as never)}) as r
    `;

    for (const table of ["payment_allocations", "payments", "service_calls", "order_items", "orders", "guest_sessions"]) {
      expect(await count(table, demo.restaurantId), table).toBe(0);
    }
    // Only the fresh Table 1 session and its two system events remain.
    const sessions = await sql<{ id: string; status: string; qr_ordering_enabled: boolean; number: number; session_pin: string }[]>`
      select ts.id, ts.status, ts.qr_ordering_enabled, t.number, ts.session_pin
      from public.table_sessions ts join public.tables t on t.id = ts.table_id
      where ts.restaurant_id = ${demo.restaurantId}
    `;
    expect(sessions).toEqual([
      { id: result.r.table_session_id, status: "open", qr_ordering_enabled: true, number: 1, session_pin: "4821" },
    ]);
    const events = await sql<{ event_type: string; actor_type: string }[]>`
      select event_type, actor_type from public.order_events where restaurant_id = ${demo.restaurantId} order by created_at, event_type
    `;
    expect(events.map((event) => event.event_type).sort()).toEqual(["demo_reset", "session_opened"]);
    expect(events.every((event) => event.actor_type === "system")).toBe(true);

    // Settings restored.
    const [settings] = await sql`
      select name, ordering_mode, service_fee_pct::text as fee, kds_warn_minutes, is_demo, expires_at
      from public.restaurants where id = ${demo.restaurantId}
    `;
    expect(settings).toEqual({
      name: "Korzó Bisztró",
      ordering_mode: "waiter_approval",
      fee: "10.00",
      kds_warn_minutes: 15,
      is_demo: true,
      expires_at: null,
    });

    // Staff: seed members active (names restored), others deactivated and logged out.
    const staff = await sql<{ id: string; name: string; is_active: boolean }[]>`
      select id, name, is_active from public.staff_users where restaurant_id = ${demo.restaurantId}
    `;
    const seedIds = new Set(seed.staff.map((member) => member.id));
    expect(staff.filter((member) => member.is_active).map((member) => member.name).sort()).toEqual(
      STAFF.map((member) => member.name).sort(),
    );
    expect(staff.filter((member) => !seedIds.has(member.id)).every((member) => !member.is_active)).toBe(true);

    const logins = await sql<{ token_hash: string; staff_id: string; revoked_at: string | null }[]>`
      select token_hash, staff_id, revoked_at from public.staff_sessions where restaurant_id = ${demo.restaurantId}
    `;
    // Live seed login kept untouched; revoked + expired rows purged; non-seed login revoked.
    expect(logins.find((row) => row.token_hash === liveTokenHash)?.revoked_at).toBeNull();
    expect(logins.filter((row) => seedIds.has(row.staff_id))).toHaveLength(1);
    expect(logins.filter((row) => !seedIds.has(row.staff_id)).every((row) => row.revoked_at !== null)).toBe(true);

    // Tables: 8 seed tables active, existing QR boards keep their token, table 9 deactivated.
    const tables = await sql<{ number: number; is_active: boolean; qr_token: string }[]>`
      select number, is_active, qr_token from public.tables where restaurant_id = ${demo.restaurantId} order by number
    `;
    expect(tables.filter((table) => table.is_active).map((table) => table.number)).toEqual(TABLES.map((table) => table.number));
    expect(tables.find((table) => table.number === 9)?.is_active).toBe(false);
    expect(tables.find((table) => table.number === 1)?.qr_token).toBe(originalTable1Token);

    // Menu: exactly the seed set active and available; test-menu rows deactivated.
    const [menu] = await sql<{ categories: number; items: number; unavailable: number; groups: number; options: number }[]>`
      select
        (select count(*)::int from public.categories where restaurant_id = ${demo.restaurantId} and is_active) as categories,
        (select count(*)::int from public.menu_items where restaurant_id = ${demo.restaurantId} and is_active) as items,
        (select count(*)::int from public.menu_items where restaurant_id = ${demo.restaurantId} and is_active and not is_available) as unavailable,
        (select count(*)::int from public.modifier_groups where restaurant_id = ${demo.restaurantId}) as groups,
        (select count(*)::int from public.modifier_options where restaurant_id = ${demo.restaurantId}) as options
    `;
    expect(menu).toEqual({
      categories: MENU.length,
      items: MENU.reduce((sum, category) => sum + category.items.length, 0),
      unavailable: 0,
      groups: seed.groups.length,
      options: seed.options.length,
    });

    // The production tenant was not touched.
    expect(await count("orders", prod.restaurantId)).toBe(1);
    expect(await count("order_events", prod.restaurantId)).toBe(2);
  });

  it("is repeatable: a second reset gives the same state", async () => {
    await addActivity(demo, 1);
    await sql`select public.reset_demo_tenant_tx(${demo.restaurantId}, ${sql.json((await buildKorzoSeed(demo.restaurantId)) as never)})`;
    expect(await count("orders", demo.restaurantId)).toBe(0);
    expect(await count("table_sessions", demo.restaurantId)).toBe(1);
    expect(await count("order_events", demo.restaurantId)).toBe(2);
  });

  it("purges expired sandboxes but never a demo tenant without expiry", async () => {
    const expired = await createTestTenant(sql, { tables: 1, isDemo: true });
    await sql`update public.restaurants set expires_at = now() - interval '1 minute' where id = ${expired.restaurantId}`;
    await sql`select public.reset_demo_tenant_tx(${demo.restaurantId}, ${sql.json((await buildKorzoSeed(demo.restaurantId)) as never)})`;
    expect(await sql`select 1 from public.restaurants where id = ${expired.restaurantId}`).toHaveLength(0);
    expect(await sql`select 1 from public.restaurants where id = ${demo.restaurantId}`).toHaveLength(1);
  });
});
