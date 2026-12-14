/**
 * KDS services (CLAUDE.md §5.3, §5.7, §3.3, §3.4): what the board shows
 * (only fired items of active orders, per station; held items flagged), the
 * pings after an item action, the "Kifogyott tételek" toggle, and the role
 * guard for the KDS surfaces.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));

import { SURFACE_ROLES } from "@/lib/auth/roles";
import { authenticateStaff, createStaffSession } from "@/lib/auth/session";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, sessionTopic, staffTopic } from "@/lib/realtime/topics";
import {
  fireItem,
  getKdsBoard,
  getStationMenu,
  setItemAvailability,
  transitionItem,
  voidItem,
} from "@/lib/services/kds";
import { connectDb, secretClient } from "../../helpers/supabase";
import { createTestMenu, insertGuestSession, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
const client = secretClient();
const emitMock = vi.mocked(emitSync);

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], waiter: ["waiter", "5823"], cook: ["kitchen", "7391"], barista: ["bar", "8264"] },
    tables: 20,
  });
  other = await createTestTenant(sql, { staff: { cook: ["kitchen", "7391"] }, tables: 2 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  await createTestMenu(sql, other.restaurantId);
  await sql`update public.restaurants set kds_warn_minutes = 12, kds_late_minutes = 20 where id = ${tenant.restaurantId}`;
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

beforeEach(() => {
  emitMock.mockClear();
});

async function freshSession(): Promise<string> {
  return openTestSession(sql, tenant.restaurantId, tenant.tables[tableIndex++].id);
}

async function order(
  sessionId: string,
  lines: { id: string; qty?: number; options?: string[]; note?: string }[],
  source: "waiter" | "guest" = "waiter",
): Promise<string> {
  const guestSessionId = source === "guest" ? await insertGuestSession(sql, tenant.restaurantId, sessionId) : null;
  const { data, error } = await client.rpc("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: sessionId,
    p_source: source,
    p_staff_id: source === "waiter" ? tenant.staff.waiter.id : null,
    p_guest_session_id: guestSessionId,
    p_idempotency_key: randomUUID(),
    p_items: lines.map((line) => ({
      menu_item_id: line.id,
      quantity: line.qty ?? 1,
      option_ids: line.options ?? [],
      note: line.note ?? null,
    })),
  });
  if (error) throw new Error(error.message);
  return (data as { order_id: string }).order_id;
}

async function orderItemId(orderId: string, menuItemId: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    select id from public.order_items where order_id = ${orderId} and menu_item_id = ${menuItemId}
  `;
  return row.id;
}

describe("getKdsBoard", () => {
  it("shows only fired items of active orders on this station, held items flagged", async () => {
    const activeSession = await freshSession();
    const active = await order(activeSession, [
      { id: menu.items.soup, qty: 2, note: "Hagyma nélkül" },
      { id: menu.items.pork, options: [menu.options.salad, menu.options.tartar] },
      { id: menu.items.lemonade },
    ]);

    const pendingSession = await freshSession();
    const pending = await order(pendingSession, [{ id: menu.items.soup }, { id: menu.items.lemonade }], "guest");

    const rejectedSession = await freshSession();
    const rejected = await order(rejectedSession, [{ id: menu.items.soup }], "guest");
    await sql`update public.orders set status = 'rejected' where id = ${rejected}`;

    const kitchen = await getKdsBoard(tenant.restaurantId, "kitchen");
    expect(kitchen.warnMinutes).toBe(12);
    expect(kitchen.lateMinutes).toBe(20);
    expect(typeof kitchen.serverNow).toBe("number");

    const kitchenOrders = new Set(kitchen.items.map((item) => item.orderId));
    expect(kitchenOrders.has(active)).toBe(true);
    expect(kitchenOrders.has(pending)).toBe(false);
    expect(kitchenOrders.has(rejected)).toBe(false);

    const ofActive = kitchen.items.filter((item) => item.orderId === active);
    expect(ofActive).toHaveLength(2);
    const soup = ofActive.find((item) => item.nameHu === "Leves")!;
    expect(soup).toMatchObject({
      activeQty: 2,
      note: "Hagyma nélkül",
      courseStatus: "fired",
      itemStatus: "queued",
      tableLabel: "Asztal 1",
      source: "waiter",
      allergens: ["celery", "gluten"],
    });
    expect(soup.firedAt).not.toBeNull();
    const pork = ofActive.find((item) => item.nameHu === "Rántott szelet")!;
    expect(pork.courseStatus).toBe("held");
    expect(pork.modifiers.map((modifier) => modifier.labelHu)).toEqual(["Saláta", "Tartár"]);
    expect(pork).not.toHaveProperty("unitPriceHuf");

    const bar = await getKdsBoard(tenant.restaurantId, "bar");
    expect(bar.items.every((item) => item.nameHu === "Limonádé")).toBe(true);
    expect(bar.items.map((item) => item.orderId)).toEqual([active]);
  });

  it("drops served, cancelled and closed-session items; partial voids reduce activeQty", async () => {
    const sessionId = await freshSession();
    const id = await order(sessionId, [{ id: menu.items.soup, qty: 3 }, { id: menu.items.cake }]);
    const soup = await orderItemId(id, menu.items.soup);
    const cake = await orderItemId(id, menu.items.cake);

    await voidItem({ restaurantId: tenant.restaurantId, staffId: tenant.staff.cook.id, itemId: soup, quantity: 1, reason: "out_of_stock", expectedVersion: null });
    let board = await getKdsBoard(tenant.restaurantId, "kitchen");
    expect(board.items.find((item) => item.id === soup)?.activeQty).toBe(2);

    await voidItem({ restaurantId: tenant.restaurantId, staffId: tenant.staff.cook.id, itemId: cake, quantity: 1, reason: "guest_request", expectedVersion: null });
    board = await getKdsBoard(tenant.restaurantId, "kitchen");
    expect(board.items.some((item) => item.id === cake)).toBe(false);

    await sql`update public.order_items set item_status = 'served', started_at = now(), ready_at = now(), served_at = now() where id = ${soup}`;
    board = await getKdsBoard(tenant.restaurantId, "kitchen");
    expect(board.items.some((item) => item.id === soup)).toBe(false);

    const closedSession = await freshSession();
    const closedOrder = await order(closedSession, [{ id: menu.items.soup }]);
    await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${closedSession}`;
    board = await getKdsBoard(tenant.restaurantId, "kitchen");
    expect(board.items.some((item) => item.orderId === closedOrder)).toBe(false);
  });

  it("never shows another tenant's items", async () => {
    expect((await getKdsBoard(tenant.restaurantId, "kitchen")).items.length).toBeGreaterThan(0);
    expect((await getKdsBoard(other.restaurantId, "kitchen")).items).toEqual([]);
    expect((await getKdsBoard(other.restaurantId, "bar")).items).toEqual([]);
  });
});

describe("item actions", () => {
  it("transition pings the station's KDS, staff and session topics", async () => {
    const sessionId = await freshSession();
    const id = await order(sessionId, [{ id: menu.items.lemonade }]);
    const lemonade = await orderItemId(id, menu.items.lemonade);
    const result = await transitionItem({
      restaurantId: tenant.restaurantId,
      staffId: tenant.staff.barista.id,
      itemId: lemonade,
      toStatus: "preparing",
      expectedVersion: 1,
    });
    expect(result).toEqual({ ok: true, itemId: lemonade, version: 2, itemStatus: "preparing", courseStatus: "fired" });
    expect(emitMock).toHaveBeenCalledTimes(1);
    expect(emitMock.mock.calls[0][0]).toEqual([
      kdsTopic(tenant.restaurantId, "bar"),
      staffTopic(tenant.restaurantId),
      sessionTopic(tenant.restaurantId, sessionId),
    ]);
  });

  it("maps typed errors and does not ping on failure", async () => {
    const sessionId = await freshSession();
    const id = await order(sessionId, [{ id: menu.items.soup }]);
    const soup = await orderItemId(id, menu.items.soup);
    const stale = await transitionItem({
      restaurantId: tenant.restaurantId,
      staffId: tenant.staff.cook.id,
      itemId: soup,
      toStatus: "preparing",
      expectedVersion: 9,
    });
    expect(stale).toEqual({ ok: false, code: "stale" });
    const forbidden = await transitionItem({
      restaurantId: tenant.restaurantId,
      staffId: tenant.staff.barista.id,
      itemId: soup,
      toStatus: "preparing",
      expectedVersion: 1,
    });
    expect(forbidden).toEqual({ ok: false, code: "forbidden" });
    const notFound = await fireItem({ restaurantId: other.restaurantId, staffId: other.staff.cook.id, itemId: soup });
    expect(notFound).toEqual({ ok: false, code: "not_found" });
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("fireItem on a held main pings the kitchen topic", async () => {
    const sessionId = await freshSession();
    const id = await order(sessionId, [{ id: menu.items.soup }, { id: menu.items.steak }]);
    const steak = await orderItemId(id, menu.items.steak);
    const result = await fireItem({ restaurantId: tenant.restaurantId, staffId: tenant.staff.cook.id, itemId: steak });
    expect(result).toMatchObject({ ok: true, courseStatus: "fired" });
    expect(emitMock.mock.calls[0][0]).toContain(kdsTopic(tenant.restaurantId, "kitchen"));
  });
});

describe("Kifogyott tételek", () => {
  it("lists only this station's active items", async () => {
    const kitchen = await getStationMenu(tenant.restaurantId, "kitchen");
    const names = kitchen.map((item) => item.nameHu);
    expect(names).toContain("Leves");
    expect(names).toContain("Elfogyott étel");
    expect(names).not.toContain("Régi étel");
    expect(names).not.toContain("Limonádé");
    const bar = await getStationMenu(tenant.restaurantId, "bar");
    expect(bar.map((item) => item.nameHu).sort()).toEqual(["Limonádé", "Sör"]);
  });

  it("toggles availability for own-station items and pings menu + KDS topics", async () => {
    const off = await setItemAvailability({ restaurantId: tenant.restaurantId, station: "kitchen", menuItemId: menu.items.cake, available: false });
    expect(off).toEqual({ ok: true });
    const [row] = await sql<{ is_available: boolean }[]>`select is_available from public.menu_items where id = ${menu.items.cake}`;
    expect(row.is_available).toBe(false);
    expect(emitMock.mock.calls[0][0]).toEqual([menuTopic(tenant.restaurantId), kdsTopic(tenant.restaurantId, "kitchen")]);
    await setItemAvailability({ restaurantId: tenant.restaurantId, station: "kitchen", menuItemId: menu.items.cake, available: true });
  });

  it("refuses another station's item and another tenant's item", async () => {
    expect(
      await setItemAvailability({ restaurantId: tenant.restaurantId, station: "kitchen", menuItemId: menu.items.beer, available: false }),
    ).toEqual({ ok: false, code: "forbidden" });
    expect(
      await setItemAvailability({ restaurantId: other.restaurantId, station: "kitchen", menuItemId: menu.items.cake, available: false }),
    ).toEqual({ ok: false, code: "not_found" });
    const [beer] = await sql<{ is_available: boolean }[]>`select is_available from public.menu_items where id = ${menu.items.beer}`;
    expect(beer.is_available).toBe(true);
    expect(emitMock).not.toHaveBeenCalled();
  });
});

describe("KDS surface role guard", () => {
  async function tokenFor(key: string): Promise<string> {
    return (await createStaffSession(tenant.restaurantId, tenant.staff[key].id)).token;
  }

  it("kitchen surface: kitchen and admin pass; waiter and bar are role_forbidden", async () => {
    const slug = tenant.slug;
    for (const [key, expected] of [
      ["cook", true],
      ["admin", true],
      ["waiter", false],
      ["barista", false],
    ] as const) {
      const result = await authenticateStaff({ slug, token: await tokenFor(key), roles: SURFACE_ROLES.kitchen });
      expect(result.ok, key).toBe(expected);
      if (!result.ok) expect(result.reason).toBe("role_forbidden");
    }
  });

  it("bar surface: bar and admin pass; kitchen is role_forbidden", async () => {
    const slug = tenant.slug;
    expect((await authenticateStaff({ slug, token: await tokenFor("barista"), roles: SURFACE_ROLES.bar })).ok).toBe(true);
    expect((await authenticateStaff({ slug, token: await tokenFor("admin"), roles: SURFACE_ROLES.bar })).ok).toBe(true);
    expect(await authenticateStaff({ slug, token: await tokenFor("cook"), roles: SURFACE_ROLES.bar })).toEqual({
      ok: false,
      reason: "role_forbidden",
    });
  });

  it("another tenant's slug is a tenant mismatch", async () => {
    const result = await authenticateStaff({ slug: other.slug, token: await tokenFor("cook"), roles: SURFACE_ROLES.kitchen });
    expect(result).toEqual({ ok: false, reason: "tenant_mismatch" });
  });
});
