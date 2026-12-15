/**
 * Migration 0010: the seed helpers demo_restore_seed and demo_open_seed_table
 * refuse non-demo restaurants as their first step, so they are safe even when
 * called directly with the service key (not only through reset_demo_tenant_tx
 * or create_sandbox_tenant_tx).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildKorzoSeed } from "@/lib/services/demo";
import { connectDb } from "../helpers/supabase";
import { createTestMenu } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();

let prod: TestTenant;

/** Everything the helpers could touch for one restaurant, in a stable order. */
async function snapshot(restaurantId: string): Promise<unknown> {
  const [restaurant] = await sql`
    select name, ordering_mode, service_fee_pct::text as fee, business_day_cutoff_hour, timezone,
           kds_warn_minutes, kds_late_minutes, is_demo, expires_at
      from public.restaurants where id = ${restaurantId}
  `;
  const staff = await sql`
    select id, name, role, pin_hash, is_active from public.staff_users where restaurant_id = ${restaurantId} order by id
  `;
  const staffSessions = await sql`
    select id, revoked_at from public.staff_sessions where restaurant_id = ${restaurantId} order by id
  `;
  const tables = await sql`
    select id, number, label, zone, capacity, qr_token, is_active from public.tables where restaurant_id = ${restaurantId} order by number
  `;
  const categories = await sql`
    select id, name_hu, name_en, station, default_course, sort_order, is_active from public.categories
     where restaurant_id = ${restaurantId} order by id
  `;
  const items = await sql`
    select id, category_id, name_hu, price_huf, vat_rate, allergens, is_available, image_url, sort_order, is_active
      from public.menu_items where restaurant_id = ${restaurantId} order by id
  `;
  const groups = await sql`
    select id, menu_item_id, name_hu, min_select, max_select from public.modifier_groups where restaurant_id = ${restaurantId} order by id
  `;
  const options = await sql`
    select id, group_id, label_hu, price_delta_huf, is_available from public.modifier_options where restaurant_id = ${restaurantId} order by id
  `;
  const sessions = await sql`
    select id, status, qr_ordering_enabled from public.table_sessions where restaurant_id = ${restaurantId} order by id
  `;
  const events = await sql`select id from public.order_events where restaurant_id = ${restaurantId} order by id`;
  return { restaurant, staff, staffSessions, tables, categories, items, groups, options, sessions, events };
}

beforeAll(async () => {
  prod = await createTestTenant(sql, { staff: { admin: ["admin", "5193"], waiter: ["waiter", "6284"] }, tables: 3 });
  await createTestMenu(sql, prod.restaurantId);
  await sql`
    insert into public.staff_sessions (restaurant_id, staff_id, token_hash, expires_at)
    values (${prod.restaurantId}, ${prod.staff.waiter.id}, ${randomUUID().replace(/-/g, "").repeat(2)}, now() + interval '1 hour')
  `;
});

afterAll(async () => {
  await deleteTestTenants(sql, [prod].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("seed helpers refuse non-demo restaurants (0010)", () => {
  it("demo_restore_seed called directly on a production tenant: GF_NOT_DEMO, staff/tables/menu unchanged", async () => {
    const seed = await buildKorzoSeed(prod.restaurantId);
    const before = await snapshot(prod.restaurantId);
    await expect(sql`select public.demo_restore_seed(${prod.restaurantId}, ${sql.json(seed as never)})`).rejects.toThrow(/GF_NOT_DEMO/);
    expect(await snapshot(prod.restaurantId)).toEqual(before);
  });

  it("demo_open_seed_table called directly on a production tenant: GF_NOT_DEMO, no session opened, nothing changed", async () => {
    const seed = await buildKorzoSeed(prod.restaurantId);
    const before = await snapshot(prod.restaurantId);
    await expect(sql`select public.demo_open_seed_table(${prod.restaurantId}, ${sql.json(seed as never)})`).rejects.toThrow(
      /GF_NOT_DEMO/,
    );
    expect(await snapshot(prod.restaurantId)).toEqual(before);
  });

  it("an unknown restaurant id is refused with GF_NOT_FOUND by both helpers", async () => {
    const missing = randomUUID();
    const seed = await buildKorzoSeed(missing);
    await expect(sql`select public.demo_restore_seed(${missing}, ${sql.json(seed as never)})`).rejects.toThrow(/GF_NOT_FOUND/);
    await expect(sql`select public.demo_open_seed_table(${missing}, ${sql.json(seed as never)})`).rejects.toThrow(/GF_NOT_FOUND/);
  });
});
