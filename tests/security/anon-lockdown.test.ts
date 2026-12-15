/**
 * The publishable key (anyone's browser) must not be able to read or write any
 * public table or call any function (CLAUDE.md §3.2, §10). Tables and functions
 * are discovered from the catalog, so new ones are covered automatically.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { anonClient, connectDb, randomSuffix } from "../helpers/supabase";

const sql = connectDb();
const anon = anonClient();

const tableRows = await sql<{ table_name: string }[]>`
  select table_name
  from information_schema.tables
  where table_schema = 'public' and table_type = 'BASE TABLE'
  order by table_name
`;
const tables = tableRows.map((row) => row.table_name);

const columnRows = await sql<{ table_name: string; column_name: string }[]>`
  select table_name, column_name
  from information_schema.columns
  where table_schema = 'public'
  order by table_name, ordinal_position
`;
const firstColumn = new Map<string, string>();
for (const row of columnRows) {
  if (!firstColumn.has(row.table_name)) firstColumn.set(row.table_name, row.column_name);
}

const functionRows = await sql<{ proname: string }[]>`
  select distinct p.proname
  from pg_proc p
  join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public'
  order by p.proname
`;
const functions = functionRows.map((row) => row.proname);

async function rowCount(table: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql.identifier("public", table)}`;
  return row.n;
}

afterAll(async () => {
  await sql.end({ timeout: 5 });
});

describe("catalog discovery", () => {
  it("finds the full Phase 1A schema", () => {
    for (const expected of [
      "restaurants", "staff_users", "staff_sessions", "tables", "table_sessions", "guest_sessions",
      "categories", "menu_items", "modifier_groups", "modifier_options", "orders", "order_items",
      "order_events", "service_calls", "payments", "payment_allocations", "rate_limits", "schema_migrations",
    ]) {
      expect(tables).toContain(expected);
    }
    expect(functions).toContain("check_rate_limit");
    expect(functions).toContain("reserve_rate_limit_attempt");
    expect(functions).toContain("release_rate_limit_attempt");
    expect(functions).toContain("create_order_tx");
    expect(functions).toContain("invalidate_guest_sessions");
    expect(functions).toContain("kds_assert_actor");
    expect(functions).toContain("transition_item_status_tx");
    expect(functions).toContain("void_order_item_tx");
    expect(functions).toContain("fire_course_tx");
    for (const fn of [
      "open_table_session_tx",
      "set_qr_ordering_tx",
      "waiter_lock_pending_order",
      "approve_order_tx",
      "reject_order_tx",
      "transfer_table_tx",
      "resolve_service_call_tx",
      "close_table_session_tx",
      "money_round_half_up",
      "order_item_paid_huf",
      "session_item_balances",
      "create_payment_tx",
      "refund_payment_tx",
      "admin_overview_stats",
      "delete_modifier_group_tx",
      "demo_restore_seed",
      "demo_open_seed_table",
      "purge_expired_sandboxes",
      "reset_demo_tenant_tx",
      "create_sandbox_tenant_tx",
    ]) {
      expect(functions).toContain(fn);
    }
  });
});

describe.each(tables)("publishable key vs table %s", (table) => {
  const column = () => firstColumn.get(table) ?? "id";

  it("cannot select rows", async () => {
    const { data, error } = await anon.from(table).select("*").limit(5);
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });

  it("cannot insert", async () => {
    const before = await rowCount(table);
    const { error } = await anon.from(table).insert({});
    expect(error).not.toBeNull();
    expect(await rowCount(table)).toBe(before);
  });

  it("cannot update", async () => {
    const col = column();
    const { data, error } = await anon.from(table).update({ [col]: null }).not(col, "is", null).select();
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });

  it("cannot delete", async () => {
    const before = await rowCount(table);
    const col = column();
    const { data, error } = await anon.from(table).delete().not(col, "is", null).select();
    expect(error !== null || (data ?? []).length === 0).toBe(true);
    expect(await rowCount(table)).toBe(before);
  });
});

describe("publishable key vs existing rows (canaries)", () => {
  const canarySlug = `gf-canary-${randomSuffix()}`;
  const canaryBucket = `test:canary:${randomUUID()}`;
  let canaryId = "";

  beforeAll(async () => {
    const [row] = await sql<{ id: string }[]>`
      insert into public.restaurants (slug, name) values (${canarySlug}, 'Canary') returning id
    `;
    canaryId = row.id;
    await sql`
      insert into public.rate_limits (bucket_key, window_start, attempts) values (${canaryBucket}, now(), 1)
    `;
  });

  afterAll(async () => {
    await sql`delete from public.restaurants where id = ${canaryId}`;
    await sql`delete from public.rate_limits where bucket_key = ${canaryBucket}`;
  });

  it("cannot read a known restaurant by id", async () => {
    const { data, error } = await anon.from("restaurants").select("id, slug").eq("id", canaryId);
    expect(error !== null || (data ?? []).length === 0).toBe(true);
  });

  it("cannot modify or delete a known restaurant", async () => {
    await anon.from("restaurants").update({ name: "Pwned", is_demo: true }).eq("id", canaryId);
    await anon.from("restaurants").delete().eq("id", canaryId);
    const rows = await sql<{ name: string; is_demo: boolean }[]>`
      select name, is_demo from public.restaurants where id = ${canaryId}
    `;
    expect(rows).toEqual([{ name: "Canary", is_demo: false }]);
  });

  it("cannot reset or delete a rate-limit bucket", async () => {
    await anon.from("rate_limits").update({ attempts: 0 }).eq("bucket_key", canaryBucket);
    await anon.from("rate_limits").delete().eq("bucket_key", canaryBucket);
    const rows = await sql<{ attempts: number }[]>`
      select attempts from public.rate_limits where bucket_key = ${canaryBucket}
    `;
    expect(rows).toEqual([{ attempts: 1 }]);
  });
});

describe("publishable key vs RPCs", () => {
  it("cannot call check_rate_limit", async () => {
    const key = `test:anon-rpc:${randomUUID()}`;
    const { data, error } = await anon.rpc("check_rate_limit", {
      p_key: key,
      p_max: 5,
      p_window_seconds: 60,
    });
    expect(error).not.toBeNull();
    expect(data).toBeNull();
    const rows = await sql`select 1 from public.rate_limits where bucket_key = ${key}`;
    expect(rows.length).toBe(0);
  });

  it("cannot call create_order_tx with plausible arguments (no order is written)", async () => {
    const key = `anon-${randomUUID()}`;
    const { data, error } = await anon.rpc("create_order_tx", {
      p_restaurant_id: randomUUID(),
      p_table_session_id: randomUUID(),
      p_source: "guest",
      p_staff_id: null,
      p_guest_session_id: randomUUID(),
      p_idempotency_key: key,
      p_items: [{ menu_item_id: randomUUID(), quantity: 1, option_ids: [], note: null }],
      p_main_after_starter: true,
      p_dessert_now: false,
    });
    expect(error).not.toBeNull();
    expect(data).toBeNull();
    const rows = await sql`select 1 from public.orders where idempotency_key = ${key}`;
    expect(rows.length).toBe(0);
  });

  it("cannot call invalidate_guest_sessions (trigger function)", async () => {
    const { data, error } = await anon.rpc("invalidate_guest_sessions", {});
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });

  it("cannot call the KDS RPCs with plausible arguments", async () => {
    const restaurantId = randomUUID();
    const calls = [
      anon.rpc("transition_item_status_tx", {
        p_restaurant_id: restaurantId,
        p_staff_id: randomUUID(),
        p_item_id: randomUUID(),
        p_to_status: "preparing",
        p_expected_version: 1,
      }),
      anon.rpc("void_order_item_tx", {
        p_restaurant_id: restaurantId,
        p_staff_id: randomUUID(),
        p_item_id: randomUUID(),
        p_quantity: 1,
        p_reason: "guest_request",
        p_expected_version: null,
      }),
      anon.rpc("fire_course_tx", { p_restaurant_id: restaurantId, p_staff_id: randomUUID(), p_item_id: randomUUID() }),
      anon.rpc("kds_assert_actor", {
        p_restaurant_id: restaurantId,
        p_staff_id: randomUUID(),
        p_station: "kitchen",
        p_roles: ["kitchen"],
      }),
    ];
    for (const { data, error } of await Promise.all(calls)) {
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    }
  });

  it("cannot call the waiter RPCs with plausible arguments (no session is opened)", async () => {
    const restaurantId = randomUUID();
    const tableId = randomUUID();
    const staffId = randomUUID();
    const sessionId = randomUUID();
    const orderId = randomUUID();
    const calls = [
      anon.rpc("open_table_session_tx", {
        p_restaurant_id: restaurantId,
        p_staff_id: staffId,
        p_table_id: tableId,
        p_qr_ordering_enabled: true,
        p_session_pin: "5917",
      }),
      anon.rpc("set_qr_ordering_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_table_session_id: sessionId, p_enabled: true }),
      anon.rpc("waiter_lock_pending_order", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_order_id: orderId }),
      anon.rpc("approve_order_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_order_id: orderId }),
      anon.rpc("reject_order_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_order_id: orderId, p_reason: "other" }),
      anon.rpc("fire_course_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_table_session_id: sessionId, p_course: "main" }),
      anon.rpc("transfer_table_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_table_session_id: sessionId, p_to_table_id: tableId }),
      anon.rpc("resolve_service_call_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_service_call_id: randomUUID() }),
      anon.rpc("close_table_session_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_table_session_id: sessionId }),
    ];
    for (const { data, error } of await Promise.all(calls)) {
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    }
    const rows = await sql`select 1 from public.table_sessions where table_id = ${tableId}`;
    expect(rows.length).toBe(0);
  });

  it("cannot call the payment RPCs with plausible arguments (no payment is written)", async () => {
    const restaurantId = randomUUID();
    const staffId = randomUUID();
    const sessionId = randomUUID();
    const calls = [
      anon.rpc("money_round_half_up", { p_numerator: 5, p_denominator: 2 }),
      anon.rpc("order_item_paid_huf", { p_restaurant_id: restaurantId, p_item_id: randomUUID() }),
      anon.rpc("session_item_balances", { p_restaurant_id: restaurantId, p_table_session_id: sessionId }),
      anon.rpc("create_payment_tx", {
        p_restaurant_id: restaurantId,
        p_staff_id: staffId,
        p_table_session_id: sessionId,
        p_method: "card",
        p_idempotency_key: randomUUID(),
        p_allocations: [{ order_item_id: randomUUID(), amount_huf: 1000 }],
        p_items_gross_huf: 1000,
        p_service_fee_huf: 0,
        p_service_fee_waived: false,
        p_tip_huf: 0,
        p_rounding_huf: 0,
        p_total_huf: 1000,
        p_vat_breakdown: [],
      }),
      anon.rpc("refund_payment_tx", { p_restaurant_id: restaurantId, p_staff_id: staffId, p_payment_id: randomUUID(), p_reason: "other" }),
    ];
    for (const { data, error } of await Promise.all(calls)) {
      expect(error).not.toBeNull();
      expect(data).toBeNull();
    }
    const rows = await sql`select 1 from public.payments where table_session_id = ${sessionId}`;
    expect(rows.length).toBe(0);
  });

  it("cannot call the admin RPCs with real ids (no stats leak, no group is deleted)", async () => {
    const [restaurant] = await sql<{ id: string }[]>`
      insert into public.restaurants (slug, name) values (${`gf-anon-admin-${randomSuffix()}`}, 'Anon Admin') returning id
    `;
    try {
      const [category] = await sql<{ id: string }[]>`
        insert into public.categories (restaurant_id, name_hu, station, default_course)
        values (${restaurant.id}, 'Főételek', 'kitchen', 'main') returning id
      `;
      const [item] = await sql<{ id: string }[]>`
        insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate)
        values (${restaurant.id}, ${category.id}, 'Pörkölt', 3990, 5) returning id
      `;
      const [group] = await sql<{ id: string }[]>`
        insert into public.modifier_groups (restaurant_id, menu_item_id, name_hu) values (${restaurant.id}, ${item.id}, 'Köret') returning id
      `;
      await sql`insert into public.modifier_options (restaurant_id, group_id, label_hu) values (${restaurant.id}, ${group.id}, 'Galuska')`;

      const calls = [
        anon.rpc("admin_overview_stats", {
          p_restaurant_id: restaurant.id,
          p_from: new Date(Date.now() - 86_400_000).toISOString(),
          p_to: new Date().toISOString(),
        }),
        anon.rpc("delete_modifier_group_tx", { p_restaurant_id: restaurant.id, p_group_id: group.id }),
      ];
      for (const { data, error } of await Promise.all(calls)) {
        expect(error).not.toBeNull();
        expect(data).toBeNull();
      }
      expect(await sql`select 1 from public.modifier_groups where id = ${group.id}`).toHaveLength(1);
      expect(await sql`select 1 from public.modifier_options where group_id = ${group.id}`).toHaveLength(1);
    } finally {
      await sql`delete from public.restaurants where id = ${restaurant.id}`;
    }
  });

  it("cannot reset a demo tenant, create a sandbox or purge sandboxes", async () => {
    const [demo] = await sql<{ id: string }[]>`
      insert into public.restaurants (slug, name, is_demo) values (${`gf-anon-demo-${randomSuffix()}`}, 'Anon Demo', true) returning id
    `;
    const [expired] = await sql<{ id: string }[]>`
      insert into public.restaurants (slug, name, is_demo, expires_at)
      values (${`gf-anon-exp-${randomSuffix()}`}, 'Anon Lejárt', true, now() - interval '1 minute') returning id
    `;
    const sandboxSlug = `gf-anon-sbx-${randomSuffix()}`;
    try {
      const seed = { restaurant: { name: "X" }, staff: [], tables: [], categories: [], items: [], groups: [], options: [], session: {} };
      const calls = [
        anon.rpc("reset_demo_tenant_tx", { p_restaurant_id: demo.id, p_seed: seed }),
        anon.rpc("demo_restore_seed", { p_restaurant_id: demo.id, p_seed: seed }),
        anon.rpc("demo_open_seed_table", { p_restaurant_id: demo.id, p_seed: seed }),
        anon.rpc("purge_expired_sandboxes", {}),
        anon.rpc("create_sandbox_tenant_tx", {
          p_restaurant_id: randomUUID(),
          p_slug: sandboxSlug,
          p_seed: seed,
          p_ttl_hours: 24,
          p_cap: 25,
        }),
      ];
      for (const { data, error } of await Promise.all(calls)) {
        expect(error).not.toBeNull();
        expect(data).toBeNull();
      }
      expect(await sql`select 1 from public.restaurants where id = ${expired.id}`).toHaveLength(1);
      expect(await sql`select 1 from public.restaurants where slug = ${sandboxSlug}`).toHaveLength(0);
      const [row] = await sql<{ name: string }[]>`select name from public.restaurants where id = ${demo.id}`;
      expect(row.name).toBe("Anon Demo");
    } finally {
      await sql`delete from public.restaurants where id in ${sql([demo.id, expired.id])}`;
    }
  });

  it.each(functions)("cannot call public.%s", async (fn) => {
    const { data, error } = await anon.rpc(fn, {});
    expect(error).not.toBeNull();
    expect(data).toBeNull();
  });
});
