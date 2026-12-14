/**
 * `npm run dev:approve-pending` logic (scripts/lib/dev-approve.ts): demo-only,
 * approves exactly the pending orders of that restaurant with a system event.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { approvePendingDemoOrders, DevApproveRefusedError } from "../../scripts/lib/dev-approve";
import { connectDb, secretClient } from "../helpers/supabase";
import { createTestMenu, insertGuestSession, openTestSession, type TestMenu } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();
const client = secretClient();

let demo: TestTenant;
let real: TestTenant;
let demoMenu: TestMenu;
let realMenu: TestMenu;

beforeAll(async () => {
  demo = await createTestTenant(sql, { staff: { waiter: ["waiter", "5823"] }, tables: 4, isDemo: true });
  real = await createTestTenant(sql, { tables: 1 });
  demoMenu = await createTestMenu(sql, demo.restaurantId);
  realMenu = await createTestMenu(sql, real.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [demo, real].filter(Boolean));
  await sql.end({ timeout: 5 });
});

async function guestOrder(tenant: TestTenant, tableIndex: number, menuItemIds: string[]): Promise<string> {
  const sessionId = await openTestSession(sql, tenant.restaurantId, tenant.tables[tableIndex].id);
  const guestSessionId = await insertGuestSession(sql, tenant.restaurantId, sessionId);
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: sessionId,
    p_source: "guest",
    p_staff_id: null,
    p_guest_session_id: guestSessionId,
    p_idempotency_key: randomUUID(),
    p_items: menuItemIds.map((id) => ({ menu_item_id: id, quantity: 1 })),
  });
  if (error) throw new Error(error.message);
  return (data as { order_id: string }).order_id;
}

async function statusOf(orderId: string): Promise<string> {
  const [row] = await sql<{ status: string }[]>`select status from public.orders where id = ${orderId}`;
  return row.status;
}

describe("approvePendingDemoOrders", () => {
  it("refuses a non-demo restaurant and changes nothing", async () => {
    const pending = await guestOrder(real, 0, [realMenu.items.soup]);
    await expect(approvePendingDemoOrders(sql, real.slug)).rejects.toBeInstanceOf(DevApproveRefusedError);
    expect(await statusOf(pending)).toBe("pending_approval");
  });

  it("refuses an unknown slug", async () => {
    await expect(approvePendingDemoOrders(sql, "gf-test-does-not-exist")).rejects.toBeInstanceOf(DevApproveRefusedError);
  });

  it("approves every pending order of the demo restaurant, with a system event and a fresh fired_at", async () => {
    const first = await guestOrder(demo, 0, [demoMenu.items.soup, demoMenu.items.steak, demoMenu.items.lemonade]);
    const second = await guestOrder(demo, 1, [demoMenu.items.cake]);
    const rejected = await guestOrder(demo, 2, [demoMenu.items.soup]);
    await sql`update public.orders set status = 'rejected' where id = ${rejected}`;
    await sql`update public.order_items set fired_at = now() - interval '1 hour' where order_id = ${first} and course_status = 'fired'`;

    const result = await approvePendingDemoOrders(sql, demo.slug);
    expect(result.restaurantId).toBe(demo.restaurantId);
    expect(result.approved.map((order) => order.orderId).sort()).toEqual([first, second].sort());
    expect(result.approved.find((order) => order.orderId === first)?.stations).toEqual(["bar", "kitchen"]);

    expect(await statusOf(first)).toBe("active");
    expect(await statusOf(second)).toBe("active");
    expect(await statusOf(rejected)).toBe("rejected");

    const [approval] = await sql<{ approved_by_staff_id: string | null; approved_at: Date | null }[]>`
      select approved_by_staff_id, approved_at from public.orders where id = ${first}
    `;
    expect(approval).toEqual({ approved_by_staff_id: null, approved_at: null });

    const items = await sql<{ course_status: string; fired_at: Date | null }[]>`
      select course_status, fired_at from public.order_items where order_id = ${first}
    `;
    for (const row of items) {
      if (row.course_status === "fired") expect(Date.now() - row.fired_at!.getTime()).toBeLessThan(60_000);
      else expect(row.fired_at).toBeNull();
    }

    const events = await sql<{ order_id: string; actor_type: string; actor_staff_id: string | null; event_type: string; reason: string }[]>`
      select order_id, actor_type, actor_staff_id, event_type, reason
        from public.order_events
       where restaurant_id = ${demo.restaurantId} and event_type = 'order_approved'
    `;
    expect(events).toHaveLength(2);
    for (const event of events) {
      expect(event).toMatchObject({ actor_type: "system", actor_staff_id: null, event_type: "order_approved", reason: "dev script" });
    }
  });

  it("a second run approves nothing", async () => {
    const result = await approvePendingDemoOrders(sql, demo.slug);
    expect(result.approved).toEqual([]);
  });
});
