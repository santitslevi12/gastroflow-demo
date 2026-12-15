/** create_sandbox_tenant_tx and purge_expired_sandboxes (migration 0009). */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { hashPin } from "@/lib/auth/pin";
import { SANDBOX_MENU } from "@/lib/demo/sandbox-seed";
import { buildSeedJson } from "@/lib/demo/seed-json";
import { connectDb, randomSuffix } from "../helpers/supabase";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();
const created: string[] = [];
const tenants: TestTenant[] = [];

async function createSandbox(slug: string, cap = 1000): Promise<{ restaurantId: string; token: string }> {
  const restaurantId = randomUUID();
  const token = `${randomUUID().replace(/-/g, "")}abc`;
  const seed = buildSeedJson(restaurantId, {
    restaurant: { name: "Teszt Kifőzde", orderingMode: "waiter_approval", serviceFeePct: 10 },
    staff: [{ key: "admin", name: "Admin", role: "admin", pinHash: await hashPin("5193") }],
    tables: [{ number: 1, label: "Asztal 1", zone: null, capacity: 4, qrToken: token }],
    menu: SANDBOX_MENU,
    sessionPin: "7351",
    openedByStaffKey: "admin",
  });
  created.push(restaurantId);
  await sql`select public.create_sandbox_tenant_tx(${restaurantId}, ${slug}, ${sql.json(seed as never)}, 24, ${cap})`;
  return { restaurantId, token };
}

afterAll(async () => {
  if (created.length) await sql`delete from public.restaurants where id in ${sql(created)}`;
  await deleteTestTenants(sql, tenants);
  await sql.end({ timeout: 5 });
});

describe("create_sandbox_tenant_tx", () => {
  it("creates an isolated demo tenant: 24 h expiry, waiter_approval, admin, 4×2 menu, Table 1 open with QR ordering", async () => {
    const slug = `gf-sbx-${randomSuffix()}`;
    const { restaurantId, token } = await createSandbox(slug);
    const [restaurant] = await sql<{ is_demo: boolean; ordering_mode: string; hours: number; name: string }[]>`
      select is_demo, ordering_mode, name, round(extract(epoch from expires_at - now()) / 3600)::int as hours
      from public.restaurants where id = ${restaurantId}
    `;
    expect(restaurant).toEqual({ is_demo: true, ordering_mode: "waiter_approval", name: "Teszt Kifőzde", hours: 24 });

    const staff = await sql`select role, is_active from public.staff_users where restaurant_id = ${restaurantId}`;
    expect(staff).toEqual([{ role: "admin", is_active: true }]);
    const [menu] = await sql<{ categories: number; items: number }[]>`
      select (select count(*)::int from public.categories where restaurant_id = ${restaurantId}) as categories,
             (select count(*)::int from public.menu_items where restaurant_id = ${restaurantId}) as items
    `;
    expect(menu).toEqual({ categories: 4, items: 8 });

    const sessions = await sql`
      select ts.status, ts.qr_ordering_enabled, t.number, t.qr_token
      from public.table_sessions ts join public.tables t on t.id = ts.table_id where ts.restaurant_id = ${restaurantId}
    `;
    expect(sessions).toEqual([{ status: "open", qr_ordering_enabled: true, number: 1, qr_token: token }]);
    const events = await sql`select event_type from public.order_events where restaurant_id = ${restaurantId}`;
    expect(events).toEqual([{ event_type: "session_opened" }]);
  });

  it("rejects a taken slug (GF_SLUG_TAKEN) without creating anything", async () => {
    const tenant = await createTestTenant(sql, { tables: 1 });
    tenants.push(tenant);
    const before = await sql`select count(*)::int as n from public.restaurants`;
    await expect(createSandbox(tenant.slug)).rejects.toThrow(/GF_SLUG_TAKEN/);
    expect(await sql`select count(*)::int as n from public.restaurants`).toEqual(before);
  });

  it("enforces the global cap of active sandboxes (GF_SANDBOX_CAP)", async () => {
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from public.restaurants where is_demo and expires_at > now()
    `;
    await expect(createSandbox(`gf-sbx-${randomSuffix()}`, Math.max(1, n))).rejects.toThrow(/GF_SANDBOX_CAP/);
  });
});

describe("purge_expired_sandboxes", () => {
  it("deletes expired demo tenants only (cascade), never non-expiring demos or production tenants", async () => {
    const expired = await createSandbox(`gf-sbx-${randomSuffix()}`);
    const alive = await createSandbox(`gf-sbx-${randomSuffix()}`);
    const permanentDemo = await createTestTenant(sql, { tables: 1, isDemo: true });
    const production = await createTestTenant(sql, { tables: 1 });
    tenants.push(permanentDemo, production);
    await sql`update public.restaurants set expires_at = now() - interval '1 second' where id = ${expired.restaurantId}`;

    const [{ purged }] = await sql<{ purged: number }[]>`select public.purge_expired_sandboxes() as purged`;
    expect(purged).toBeGreaterThanOrEqual(1);
    const left = await sql<{ id: string }[]>`
      select id from public.restaurants where id in ${sql([expired.restaurantId, alive.restaurantId, permanentDemo.restaurantId, production.restaurantId])}
    `;
    expect(left.map((row) => row.id).sort()).toEqual([alive.restaurantId, permanentDemo.restaurantId, production.restaurantId].sort());
    expect(await sql`select 1 from public.order_events where restaurant_id = ${expired.restaurantId}`).toHaveLength(0);
  });
});
