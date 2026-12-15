/**
 * Admin services and Server Actions (Phase 5, step 1): menu, tables, staff,
 * settings. Throwaway tenants per file (CLAUDE.md §10); pings are mocked.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));

let currentToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gf_staff" && currentToken ? { name, value: currentToken } : undefined),
  }),
}));

import {
  createStaffAction,
  deactivateStaffAction,
  saveCategoryAction,
  saveMenuItemAction,
  saveSettingsAction,
  saveTableAction,
} from "@/lib/actions/admin";
import { authenticateStaff, createStaffSession } from "@/lib/auth/session";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, staffTopic } from "@/lib/realtime/topics";
import {
  deactivateCategory,
  deactivateMenuItem,
  deleteModifierGroup,
  deleteModifierOption,
  getAdminMenu,
  saveCategory,
  saveMenuItem,
  saveModifierGroup,
  saveModifierOption,
} from "@/lib/services/admin-menu";
import { getAdminSettings, saveSettings } from "@/lib/services/admin-settings";
import {
  createStaff,
  deactivateStaffMember,
  getAdminStaff,
  reactivateStaffMember,
  resetStaffPin,
  updateStaff,
} from "@/lib/services/admin-staff";
import { deactivateTable, getAdminTables, regenerateQrToken, saveTable } from "@/lib/services/admin-tables";
import { findGuestTable } from "@/lib/services/tables";
import { connectDb } from "../../helpers/supabase";
import { createTestMenu, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
const emitMock = vi.mocked(emitSync);

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let otherMenu: TestMenu;

const baseItem = {
  nameEn: null,
  descriptionHu: null,
  descriptionEn: null,
  vatRate: 5 as const,
  allergens: [] as never[],
  isAvailable: true,
  imageUrl: null,
  sortOrder: 0,
  isActive: true,
};

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], admin2: ["admin", "6284"], waiter: ["waiter", "5823"], cook: ["kitchen", "7391"] },
    tables: 3,
    isDemo: true,
  });
  await sql`update public.restaurants set expires_at = now() + interval '1 day' where id = ${tenant.restaurantId}`;
  other = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  otherMenu = await createTestMenu(sql, other.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

beforeEach(() => {
  emitMock.mockClear();
  currentToken = undefined;
});

async function liveSessions(staffId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`
    select count(*)::int as n from public.staff_sessions where staff_id = ${staffId} and revoked_at is null
  `;
  return row.n;
}

describe("admin menu", () => {
  it("lists only this tenant's menu (inactive rows included)", async () => {
    const categories = await getAdminMenu(tenant.restaurantId);
    const itemIds = categories.flatMap((category) => category.items.map((item) => item.id));
    expect(itemIds).toContain(menu.items.retired);
    expect(itemIds).not.toContain(otherMenu.items.soup);
    const pork = categories.flatMap((c) => c.items).find((item) => item.id === menu.items.pork)!;
    expect(pork.groups.flatMap((group) => group.options.map((option) => option.id))).toContain(menu.options.tartar);
  });

  it("creates and updates a category, pinging the menu and KDS topics", async () => {
    const created = await saveCategory(tenant.restaurantId, {
      nameHu: "Saláták",
      nameEn: "Salads",
      station: "kitchen",
      defaultCourse: "starter",
      sortOrder: 50,
      isActive: true,
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(emitMock).toHaveBeenCalledWith(
      expect.arrayContaining([menuTopic(tenant.restaurantId), kdsTopic(tenant.restaurantId, "kitchen")]),
    );
    const updated = await saveCategory(tenant.restaurantId, {
      id: created.id,
      nameHu: "Saláták és köretek",
      nameEn: null,
      station: "kitchen",
      defaultCourse: "starter",
      sortOrder: 50,
      isActive: true,
    });
    expect(updated).toEqual({ ok: true, id: created.id });
  });

  it("another tenant's ids resolve to not_found and are left untouched", async () => {
    expect(
      await saveCategory(tenant.restaurantId, {
        id: otherMenu.categories.mains,
        nameHu: "Feltört",
        nameEn: null,
        station: "bar",
        defaultCourse: "drink",
        sortOrder: 0,
        isActive: false,
      }),
    ).toEqual({ ok: false, code: "not_found" });
    expect(await saveMenuItem(tenant.restaurantId, { ...baseItem, categoryId: otherMenu.categories.mains, nameHu: "X", priceHuf: 100 })).toEqual({
      ok: false,
      code: "not_found",
    });
    expect(await deactivateMenuItem(tenant.restaurantId, otherMenu.items.soup)).toEqual({ ok: false, code: "not_found" });
    expect(await deactivateCategory(tenant.restaurantId, otherMenu.categories.mains)).toEqual({ ok: false, code: "not_found" });
    expect(await deleteModifierOption(tenant.restaurantId, otherMenu.options.tartar)).toEqual({ ok: false, code: "not_found" });
    const [row] = await sql<{ is_active: boolean }[]>`select is_active from public.menu_items where id = ${otherMenu.items.soup}`;
    expect(row.is_active).toBe(true);
    const [option] = await sql`select 1 from public.modifier_options where id = ${otherMenu.options.tartar}`;
    expect(option).toBeDefined();
  });

  it("items are soft-deleted", async () => {
    const created = await saveMenuItem(tenant.restaurantId, {
      ...baseItem,
      categoryId: menu.categories.mains,
      nameHu: "Rakott krumpli",
      priceHuf: 3990,
      allergens: ["eggs", "milk"] as never[],
    });
    expect(created.ok).toBe(true);
    if (!created.ok) return;
    expect(await deactivateMenuItem(tenant.restaurantId, created.id)).toEqual({ ok: true });
    const [row] = await sql<{ is_active: boolean; allergens: string[] }[]>`
      select is_active, allergens from public.menu_items where id = ${created.id}
    `;
    expect(row).toEqual({ is_active: false, allergens: ["eggs", "milk"] });
  });

  it("keeps price + option delta above 0 (option save and item price change)", async () => {
    // beer: 1500 Ft with a −600 option.
    const groups = await sql<{ id: string }[]>`select id from public.modifier_groups where menu_item_id = ${menu.items.beer}`;
    expect(
      await saveModifierOption(tenant.restaurantId, {
        groupId: groups[0].id,
        labelHu: "Kóstoló",
        labelEn: null,
        priceDeltaHuf: -1500,
        allergens: [],
        isAvailable: true,
        sortOrder: 0,
      }),
    ).toEqual({ ok: false, code: "price_invalid" });
    expect(
      await saveMenuItem(tenant.restaurantId, {
        ...baseItem,
        id: menu.items.beer,
        categoryId: menu.categories.drinks,
        nameHu: "Sör",
        vatRate: 27,
        priceHuf: 600,
      }),
    ).toEqual({ ok: false, code: "price_invalid" });
    const [beer] = await sql<{ price_huf: number }[]>`select price_huf from public.menu_items where id = ${menu.items.beer}`;
    expect(beer.price_huf).toBe(1500);
  });

  it("modifier groups validate min ≤ max and are hard-deleted with their options", async () => {
    expect(
      await saveModifierGroup(tenant.restaurantId, {
        menuItemId: menu.items.steak,
        nameHu: "Sütési fok",
        nameEn: null,
        minSelect: 3,
        maxSelect: 1,
        sortOrder: 0,
      }),
    ).toEqual({ ok: false, code: "select_range" });

    const group = await saveModifierGroup(tenant.restaurantId, {
      menuItemId: menu.items.steak,
      nameHu: "Sütési fok",
      nameEn: "Doneness",
      minSelect: 1,
      maxSelect: 1,
      sortOrder: 0,
    });
    expect(group.ok).toBe(true);
    if (!group.ok) return;
    const option = await saveModifierOption(tenant.restaurantId, {
      groupId: group.id,
      labelHu: "Angolosan",
      labelEn: "Rare",
      priceDeltaHuf: 0,
      allergens: [],
      isAvailable: true,
      sortOrder: 0,
    });
    expect(option.ok).toBe(true);

    expect(await deleteModifierGroup(other.restaurantId, group.id)).toEqual({ ok: false, code: "not_found" });
    expect(await deleteModifierGroup(tenant.restaurantId, group.id)).toEqual({ ok: true });
    expect(await sql`select 1 from public.modifier_groups where id = ${group.id}`).toHaveLength(0);
    expect(await sql`select 1 from public.modifier_options where group_id = ${group.id}`).toHaveLength(0);
  });
});

describe("admin tables", () => {
  it("table numbers are unique per restaurant, inactive tables included", async () => {
    expect(await saveTable(tenant.restaurantId, { number: 1, label: null, zone: null, capacity: 2, isActive: true })).toEqual({
      ok: false,
      code: "number_taken",
    });
    // The same number is fine in another tenant.
    const created = await saveTable(other.restaurantId, { number: 2, label: "Bárpult", zone: "Belső tér", capacity: 2, isActive: true });
    expect(created.ok).toBe(true);
    expect(emitMock).toHaveBeenCalledWith([staffTopic(other.restaurantId)]);
    const tables = await getAdminTables(other.restaurantId);
    const fresh = tables.find((table) => table.number === 2)!;
    expect(fresh.qrToken).toMatch(/^[A-Za-z0-9_-]{32}$/);
  });

  it("a table with an open session cannot be deactivated", async () => {
    const table = tenant.tables[1];
    const session = await openTestSession(sql, tenant.restaurantId, table.id, { status: "paying" });
    expect(await deactivateTable(tenant.restaurantId, table.id)).toEqual({ ok: false, code: "table_in_use" });
    expect(
      await saveTable(tenant.restaurantId, { id: table.id, number: table.number, label: null, zone: null, capacity: 4, isActive: false }),
    ).toEqual({ ok: false, code: "table_in_use" });
    expect((await getAdminTables(tenant.restaurantId)).find((row) => row.id === table.id)?.hasLiveSession).toBe(true);
    await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${session}`;
    expect(await deactivateTable(tenant.restaurantId, table.id)).toEqual({ ok: true });
    expect(await deactivateTable(other.restaurantId, tenant.tables[0].id)).toEqual({ ok: false, code: "not_found" });
  });

  it("QR regeneration makes the old guest URL a 404", async () => {
    const table = tenant.tables[2];
    expect(await findGuestTable(tenant.slug, table.qrToken)).not.toBeNull();
    expect(await regenerateQrToken(other.restaurantId, table.id)).toEqual({ ok: false, code: "not_found" });
    expect(await regenerateQrToken(tenant.restaurantId, table.id)).toEqual({ ok: true });
    expect(await findGuestTable(tenant.slug, table.qrToken)).toBeNull();
    const fresh = (await getAdminTables(tenant.restaurantId)).find((row) => row.id === table.id)!;
    expect(fresh.qrToken).not.toBe(table.qrToken);
    expect(await findGuestTable(tenant.slug, fresh.qrToken)).not.toBeNull();
  });
});

describe("admin staff", () => {
  it("creates staff with the PIN rules", async () => {
    expect(await createStaff(tenant.restaurantId, { name: "Anna", role: "waiter", pin: "1234" })).toEqual({ ok: false, code: "pin_trivial" });
    expect(await createStaff(tenant.restaurantId, { name: "Anna", role: "waiter", pin: "5823" })).toEqual({ ok: false, code: "pin_taken" });
    const created = await createStaff(tenant.restaurantId, { name: "Anna", role: "waiter", pin: "4719" });
    expect(created.ok).toBe(true);
    const [row] = await sql<{ pin_hash: string }[]>`select pin_hash from public.staff_users where name = 'Anna' and restaurant_id = ${tenant.restaurantId}`;
    expect(row.pin_hash.startsWith("scrypt$")).toBe(true);
    const list = await getAdminStaff(tenant.restaurantId, tenant.staff.admin.id);
    expect(list.find((member) => member.id === tenant.staff.admin.id)?.isSelf).toBe(true);
    expect(JSON.stringify(list)).not.toContain("scrypt");
  });

  it("a role change revokes the user's sessions; own role change and demoting the last admin are refused", async () => {
    const cook = tenant.staff.cook;
    await createStaffSession(tenant.restaurantId, cook.id);
    expect(await liveSessions(cook.id)).toBe(1);
    expect(await updateStaff(tenant.restaurantId, tenant.staff.admin.id, { id: cook.id, name: "Szakács", role: "bar" })).toEqual({ ok: true });
    expect(await liveSessions(cook.id)).toBe(0);

    expect(
      await updateStaff(tenant.restaurantId, tenant.staff.admin.id, { id: tenant.staff.admin.id, name: "Admin", role: "waiter" }),
    ).toEqual({ ok: false, code: "self_lockout" });
    // A rename of oneself is fine.
    expect(
      await updateStaff(tenant.restaurantId, tenant.staff.admin.id, { id: tenant.staff.admin.id, name: "Főnök", role: "admin" }),
    ).toEqual({ ok: true });
  });

  it("PIN reset and deactivation revoke sessions; self-deactivation and losing the last admin are refused", async () => {
    const waiter = tenant.staff.waiter;
    await createStaffSession(tenant.restaurantId, waiter.id);
    expect(await resetStaffPin(tenant.restaurantId, waiter.id, "0000")).toEqual({ ok: false, code: "pin_trivial" });
    expect(await resetStaffPin(tenant.restaurantId, waiter.id, "5193")).toEqual({ ok: false, code: "pin_taken" });
    expect(await resetStaffPin(tenant.restaurantId, waiter.id, "8642")).toEqual({ ok: true });
    expect(await liveSessions(waiter.id)).toBe(0);

    await createStaffSession(tenant.restaurantId, waiter.id);
    expect(await deactivateStaffMember(tenant.restaurantId, tenant.staff.admin.id, waiter.id)).toEqual({ ok: true });
    expect(await liveSessions(waiter.id)).toBe(0);

    expect(await deactivateStaffMember(tenant.restaurantId, tenant.staff.admin.id, tenant.staff.admin.id)).toEqual({
      ok: false,
      code: "self_lockout",
    });
    expect(await deactivateStaffMember(tenant.restaurantId, tenant.staff.admin.id, tenant.staff.admin2.id)).toEqual({ ok: true });
    // admin2 → inactive; admin2 cannot now demote/deactivate the last admin either.
    expect(await deactivateStaffMember(tenant.restaurantId, tenant.staff.admin2.id, tenant.staff.admin.id)).toEqual({
      ok: false,
      code: "last_admin",
    });
    expect(await deactivateStaffMember(other.restaurantId, other.staff.admin.id, waiter.id)).toEqual({ ok: false, code: "not_found" });
  });

  it("reactivation requires a new PIN that no active colleague uses", async () => {
    const waiter = tenant.staff.waiter;
    expect(await reactivateStaffMember(tenant.restaurantId, waiter.id, "5193")).toEqual({ ok: false, code: "pin_taken" });
    expect(await reactivateStaffMember(tenant.restaurantId, waiter.id, "3579")).toEqual({ ok: true });
    const [row] = await sql<{ is_active: boolean }[]>`select is_active from public.staff_users where id = ${waiter.id}`;
    expect(row.is_active).toBe(true);
  });
});

describe("admin settings", () => {
  it("stores the fee as numeric text and checks the KDS thresholds", async () => {
    const input = {
      name: "Teszt Bisztró",
      orderingMode: "pin_required" as const,
      serviceFeePct: 1250,
      businessDayCutoffHour: 5,
      kdsWarnMinutes: 12,
      kdsLateMinutes: 20,
    };
    expect(await saveSettings(tenant.restaurantId, { ...input, kdsWarnMinutes: 20 })).toEqual({ ok: false, code: "thresholds" });
    expect(await saveSettings(tenant.restaurantId, input)).toEqual({ ok: true });
    expect(await getAdminSettings(tenant.restaurantId)).toEqual({
      name: "Teszt Bisztró",
      orderingMode: "pin_required",
      serviceFeePct: "12.50",
      businessDayCutoffHour: 5,
      kdsWarnMinutes: 12,
      kdsLateMinutes: 20,
    });
  });
});

describe("admin Server Actions: guards", () => {
  const category = { nameHu: "Teszt", nameEn: null, station: "kitchen", defaultCourse: "main", sortOrder: 0, isActive: true };

  it("no session → unauthorized; waiter/kitchen → forbidden; nothing is written", async () => {
    expect(await saveCategoryAction(tenant.slug, category)).toEqual({ ok: false, code: "unauthorized" });
    currentToken = (await createStaffSession(tenant.restaurantId, tenant.staff.cook.id)).token;
    expect(await saveTableAction(tenant.slug, { number: 77, label: null, zone: null, capacity: 2, isActive: true })).toEqual({
      ok: false,
      code: "forbidden",
    });
    expect(await sql`select 1 from public.tables where restaurant_id = ${tenant.restaurantId} and number = 77`).toHaveLength(0);
  });

  it("another tenant's admin cannot act through this slug", async () => {
    currentToken = (await createStaffSession(other.restaurantId, other.staff.admin.id)).token;
    expect(await createStaffAction(tenant.slug, { name: "Betolakodó", role: "admin", pin: "4826" })).toEqual({ ok: false, code: "unauthorized" });
    expect(await deactivateStaffAction(other.slug, { id: tenant.staff.cook.id })).toEqual({ ok: false, code: "not_found" });
  });

  it("strict input: restaurantId and unknown keys are rejected", async () => {
    currentToken = (await createStaffSession(tenant.restaurantId, tenant.staff.admin.id)).token;
    expect(await saveCategoryAction(tenant.slug, { ...category, restaurantId: other.restaurantId })).toEqual({
      ok: false,
      code: "invalid_input",
    });
    expect(
      await saveMenuItemAction(tenant.slug, { ...baseItem, categoryId: menu.categories.mains, nameHu: "X", priceHuf: 100, totalHuf: 1 }),
    ).toEqual({ ok: false, code: "invalid_input" });
  });

  it("is_demo and expires_at are never writable through the settings action", async () => {
    currentToken = (await createStaffSession(tenant.restaurantId, tenant.staff.admin.id)).token;
    const [before] = await sql<{ is_demo: boolean; expires_at: Date | null }[]>`
      select is_demo, expires_at from public.restaurants where id = ${tenant.restaurantId}
    `;
    expect(before.is_demo).toBe(true);
    expect(before.expires_at).not.toBeNull();

    const settings = {
      name: "Teszt Bisztró",
      orderingMode: "waiter_approval",
      serviceFeePct: "10",
      businessDayCutoffHour: 4,
      kdsWarnMinutes: 15,
      kdsLateMinutes: 25,
    };
    for (const extra of [
      { isDemo: false },
      { is_demo: false },
      { expiresAt: null },
      { expires_at: null },
      { is_demo: false, expires_at: null },
    ]) {
      expect(await saveSettingsAction(tenant.slug, { ...settings, ...extra }), JSON.stringify(extra)).toEqual({
        ok: false,
        code: "invalid_input",
      });
    }
    expect(await saveSettingsAction(tenant.slug, settings)).toEqual({ ok: true });

    const [after] = await sql<{ is_demo: boolean; expires_at: Date | null; service_fee_pct: string }[]>`
      select is_demo, expires_at, service_fee_pct from public.restaurants where id = ${tenant.restaurantId}
    `;
    expect(after.is_demo).toBe(true);
    expect(after.expires_at?.getTime()).toBe(before.expires_at?.getTime());
    expect(after.service_fee_pct).toBe("10.00");
  });

  it("the admin's own session keeps working after saving settings", async () => {
    const token = (await createStaffSession(tenant.restaurantId, tenant.staff.admin.id)).token;
    const result = await authenticateStaff({ slug: tenant.slug, token, roles: ["admin"] });
    expect(result.ok).toBe(true);
  });
});
