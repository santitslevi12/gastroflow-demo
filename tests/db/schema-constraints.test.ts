/**
 * Schema invariants from CLAUDE.md §3.6 / §4 enforced by the database itself.
 * Uses two throwaway tenants and deletes them afterwards.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { connectDb, randomQrToken, randomSuffix } from "../helpers/supabase";

const sql = connectDb();

interface Tenant {
  restaurantId: string;
  staffId: string;
  tableId: string;
  table2Id: string;
  sessionId: string;
  categoryId: string;
  menuItemId: string;
  orderId: string;
}

const created: string[] = [];

async function createTenant(): Promise<Tenant> {
  const [restaurant] = await sql<{ id: string }[]>`
    insert into public.restaurants (slug, name) values (${`gf-test-${randomSuffix()}`}, 'Teszt étterem')
    returning id
  `;
  const restaurantId = restaurant.id;
  created.push(restaurantId);

  const [staff] = await sql<{ id: string }[]>`
    insert into public.staff_users (restaurant_id, name, role, pin_hash)
    values (${restaurantId}, 'Teszt Pincér', 'waiter', 'scrypt$test') returning id
  `;
  const [table] = await sql<{ id: string }[]>`
    insert into public.tables (restaurant_id, number, qr_token)
    values (${restaurantId}, 1, ${randomQrToken()}) returning id
  `;
  const [table2] = await sql<{ id: string }[]>`
    insert into public.tables (restaurant_id, number, qr_token)
    values (${restaurantId}, 2, ${randomQrToken()}) returning id
  `;
  const [session] = await sql<{ id: string }[]>`
    insert into public.table_sessions (restaurant_id, table_id, opened_by_staff_id)
    values (${restaurantId}, ${table.id}, ${staff.id}) returning id
  `;
  const [category] = await sql<{ id: string }[]>`
    insert into public.categories (restaurant_id, name_hu, station, default_course)
    values (${restaurantId}, 'Főételek', 'kitchen', 'main') returning id
  `;
  const [menuItem] = await sql<{ id: string }[]>`
    insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate, allergens)
    values (${restaurantId}, ${category.id}, 'Gulyásleves', 2990, 27, ${["gluten", "celery"]}) returning id
  `;
  const [order] = await sql<{ id: string }[]>`
    insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id,
                               status, idempotency_key)
    values (${restaurantId}, ${session.id}, 1, 'waiter', ${staff.id}, 'active', ${randomUUID()})
    returning id
  `;
  return {
    restaurantId,
    staffId: staff.id,
    tableId: table.id,
    table2Id: table2.id,
    sessionId: session.id,
    categoryId: category.id,
    menuItemId: menuItem.id,
    orderId: order.id,
  };
}

let a: Tenant;
let b: Tenant;

beforeAll(async () => {
  a = await createTenant();
  b = await createTenant();
});

afterAll(async () => {
  if (created.length > 0) await sql`delete from public.restaurants where id in ${sql(created)}`;
  await sql.end({ timeout: 5 });
});

const FK_VIOLATION = { code: "23503" };
const UNIQUE_VIOLATION = { code: "23505" };
const CHECK_VIOLATION = { code: "23514" };

describe("tenant isolation (composite FKs)", () => {
  it("rejects a session that points at another tenant's table", async () => {
    await expect(
      sql`insert into public.table_sessions (restaurant_id, table_id) values (${b.restaurantId}, ${a.table2Id})`,
    ).rejects.toMatchObject(FK_VIOLATION);
  });

  it("rejects a menu item in another tenant's category", async () => {
    await expect(sql`
      insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate)
      values (${b.restaurantId}, ${a.categoryId}, 'Idegen', 1000, 27)
    `).rejects.toMatchObject(FK_VIOLATION);
  });

  it("rejects an order created by another tenant's staff", async () => {
    await expect(sql`
      insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id,
                                 status, idempotency_key)
      values (${b.restaurantId}, ${b.sessionId}, 99, 'waiter', ${a.staffId}, 'active', ${randomUUID()})
    `).rejects.toMatchObject(FK_VIOLATION);
  });

  it("rejects an order item whose session differs from its order's session", async () => {
    const [otherSession] = await sql<{ id: string }[]>`
      insert into public.table_sessions (restaurant_id, table_id)
      values (${a.restaurantId}, ${a.table2Id}) returning id
    `;
    await expect(sql`
      insert into public.order_items (restaurant_id, order_id, table_session_id, menu_item_id, name_hu_snapshot,
                                      station, course, course_status, fired_at, quantity, unit_price_huf, vat_rate)
      values (${a.restaurantId}, ${a.orderId}, ${otherSession.id}, ${a.menuItemId}, 'Gulyásleves',
              'kitchen', 'main', 'fired', now(), 1, 2990, 27)
    `).rejects.toMatchObject(FK_VIOLATION);
    await sql`
      update public.table_sessions set status = 'closed', closed_at = now() where id = ${otherSession.id}
    `;
  });
});

describe("table sessions", () => {
  it("allows only one open/paying session per table", async () => {
    await expect(
      sql`insert into public.table_sessions (restaurant_id, table_id) values (${a.restaurantId}, ${a.tableId})`,
    ).rejects.toMatchObject(UNIQUE_VIOLATION);
  });

  it("requires closed_at exactly when closed", async () => {
    await expect(
      sql`update public.table_sessions set status = 'closed' where id = ${a.sessionId}`,
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });
});

describe("check constraints", () => {
  it("rejects an invalid slug", async () => {
    await expect(sql`insert into public.restaurants (slug, name) values ('Bad Slug!', 'X')`).rejects.toMatchObject(
      CHECK_VIOLATION,
    );
  });

  it("rejects a VAT rate other than 5 or 27", async () => {
    await expect(sql`
      insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate)
      values (${a.restaurantId}, ${a.categoryId}, 'Rossz ÁFA', 1000, 18)
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects a non-positive price", async () => {
    await expect(sql`
      insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate)
      values (${a.restaurantId}, ${a.categoryId}, 'Ingyen', 0, 27)
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects allergen codes outside the EU-14 list", async () => {
    await expect(sql`
      insert into public.menu_items (restaurant_id, category_id, name_hu, price_huf, vat_rate, allergens)
      values (${a.restaurantId}, ${a.categoryId}, 'Ismeretlen', 1000, 27, ${["gluten", "glitter"]})
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects a service fee above 15%", async () => {
    await expect(
      sql`update public.restaurants set service_fee_pct = 15.01 where id = ${a.restaurantId}`,
    ).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects a short qr_token", async () => {
    await expect(sql`
      insert into public.tables (restaurant_id, number, qr_token) values (${a.restaurantId}, 50, 'short-token')
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects cancelled_quantity above quantity", async () => {
    await expect(sql`
      insert into public.order_items (restaurant_id, order_id, table_session_id, menu_item_id, name_hu_snapshot,
                                      station, course, course_status, fired_at, quantity, cancelled_quantity,
                                      unit_price_huf, vat_rate)
      values (${a.restaurantId}, ${a.orderId}, ${a.sessionId}, ${a.menuItemId}, 'Gulyásleves',
              'kitchen', 'main', 'fired', now(), 1, 2, 2990, 27)
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects a payment whose total does not add up", async () => {
    await expect(sql`
      insert into public.payments (restaurant_id, table_session_id, method, items_gross_huf, total_huf,
                                   idempotency_key, created_by_staff_id)
      values (${a.restaurantId}, ${a.sessionId}, 'card', 2990, 3000, ${randomUUID()}, ${a.staffId})
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("rejects cash rounding on a card payment", async () => {
    await expect(sql`
      insert into public.payments (restaurant_id, table_session_id, method, items_gross_huf, rounding_huf,
                                   total_huf, idempotency_key, created_by_staff_id)
      values (${a.restaurantId}, ${a.sessionId}, 'card', 2992, -2, 2990, ${randomUUID()}, ${a.staffId})
    `).rejects.toMatchObject(CHECK_VIOLATION);
  });

  it("enforces idempotency keys per restaurant", async () => {
    const key = randomUUID();
    await sql`
      insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id,
                                 status, idempotency_key)
      values (${a.restaurantId}, ${a.sessionId}, 2, 'waiter', ${a.staffId}, 'active', ${key})
    `;
    await expect(sql`
      insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id,
                                 status, idempotency_key)
      values (${a.restaurantId}, ${a.sessionId}, 3, 'waiter', ${a.staffId}, 'active', ${key})
    `).rejects.toMatchObject(UNIQUE_VIOLATION);
  });
});

describe("order_events append-only", () => {
  let eventId = "";

  beforeAll(async () => {
    const [event] = await sql<{ id: string }[]>`
      insert into public.order_events (restaurant_id, order_id, table_session_id, actor_type, actor_staff_id,
                                       event_type, payload)
      values (${a.restaurantId}, ${a.orderId}, ${a.sessionId}, 'staff', ${a.staffId}, 'order_created',
              ${sql.json({ items: 1 })})
      returning id
    `;
    eventId = event.id;
  });

  it("rejects UPDATE", async () => {
    await expect(
      sql`update public.order_events set reason = 'tamper' where id = ${eventId}`,
    ).rejects.toThrow(/GF_APPEND_ONLY/);
  });

  it("rejects a direct DELETE", async () => {
    await expect(sql`delete from public.order_events where id = ${eventId}`).rejects.toThrow(/GF_APPEND_ONLY/);
  });

  it("allows deleting the whole tenant (FK cascade)", async () => {
    const tenant = await createTenant();
    await sql`
      insert into public.order_events (restaurant_id, order_id, table_session_id, actor_type, event_type)
      values (${tenant.restaurantId}, ${tenant.orderId}, ${tenant.sessionId}, 'system', 'order_created')
    `;
    await sql`delete from public.restaurants where id = ${tenant.restaurantId}`;
    const rows = await sql`select 1 from public.order_events where restaurant_id = ${tenant.restaurantId}`;
    expect(rows.length).toBe(0);
  });
});
