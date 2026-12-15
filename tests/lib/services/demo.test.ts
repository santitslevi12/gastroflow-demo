/**
 * Demo hub services and actions (Phase 5, step 3): quick login, reset, sandbox
 * wizard. The demo tenant constant is pointed at a throwaway is_demo tenant, so
 * the real Korzó Bisztró data is never touched by tests.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  demoSlug: "gf-unset-demo-slug",
  ip: "10.0.0.1",
  cookieSets: [] as { name: string; value: string }[],
  staffToken: undefined as string | undefined,
}));

vi.mock("@/lib/demo/korzo-seed", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/demo/korzo-seed")>();
  return {
    ...original,
    get DEMO_RESTAURANT_SLUG() {
      return state.demoSlug;
    },
  };
});
vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));
vi.mock("next/headers", () => ({
  headers: async () => ({ get: (name: string) => (name === "x-forwarded-for" ? state.ip : null) }),
  cookies: async () => ({
    get: (name: string) => (name === "gf_staff" && state.staffToken ? { name, value: state.staffToken } : undefined),
    set: (name: string, value: string) => {
      state.cookieSets.push({ name, value });
    },
  }),
}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
  notFound: () => {
    throw new Error("NOT_FOUND");
  },
}));

import { createSandboxAction, demoQuickLoginAction, resetDemoAction } from "@/lib/actions/demo";
import { authenticateStaff, createStaffSession } from "@/lib/auth/session";
import { getEventLog } from "@/lib/services/admin-events";
import { getAdminMenu } from "@/lib/services/admin-menu";
import { getAdminOverview } from "@/lib/services/admin-overview";
import { getAdminTables } from "@/lib/services/admin-tables";
import { DEMO_RESET_MAX, getDemoLauncher } from "@/lib/services/demo";
import { findGuestTable } from "@/lib/services/tables";
import { parseEventLogQuery } from "@/lib/validation/admin";
import { connectDb, randomSuffix } from "../../helpers/supabase";
import { createTestMenu, openTestSession } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
let demo: TestTenant;
let production: TestTenant;
const sandboxSlugs: string[] = [];
const usedIps: string[] = [];

function freshIp(): string {
  const ip = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;
  usedIps.push(ip);
  state.ip = ip;
  return ip;
}

async function count(table: string, restaurantId: string): Promise<number> {
  const [row] = await sql<{ n: number }[]>`select count(*)::int as n from ${sql(`public.${table}`)} where restaurant_id = ${restaurantId}`;
  return row.n;
}

beforeAll(async () => {
  demo = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], waiter: ["waiter", "6284"], kitchen: ["kitchen", "7395"] },
    tables: 2,
    isDemo: true,
  });
  production = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 1 });
  state.demoSlug = demo.slug;
  const menu = await createTestMenu(sql, demo.restaurantId);
  const sessionId = await openTestSession(sql, demo.restaurantId, demo.tables[0].id);
  await sql`
    insert into public.orders (restaurant_id, table_session_id, ticket_no, source, created_by_staff_id, status, idempotency_key)
    values (${demo.restaurantId}, ${sessionId}, 1, 'waiter', ${demo.staff.waiter.id}, 'active', ${randomUUID()})
  `;
  void menu;
});

beforeEach(() => {
  state.cookieSets = [];
  state.staffToken = undefined;
  state.demoSlug = demo.slug;
  freshIp();
});

afterAll(async () => {
  if (sandboxSlugs.length) await sql`delete from public.restaurants where slug in ${sql(sandboxSlugs)}`;
  await deleteTestTenants(sql, [demo, production].filter(Boolean));
  for (const ip of usedIps) await sql`delete from public.rate_limits where bucket_key like ${`%:${ip}`}`;
  await sql.end({ timeout: 5 });
});

describe("no restaurant identifier from the client", () => {
  const extras = [
    { slug: "gf-other" },
    { restaurantId: randomUUID() },
    { restaurant_id: randomUUID() },
    { restaurantSlug: "korzo-bisztro" },
  ];

  it.each(extras)("quick login rejects extra field %o: no cookie, no session", async (extra) => {
    const before = await count("staff_sessions", demo.restaurantId);
    expect(await demoQuickLoginAction({ role: "waiter", ...extra })).toEqual({ ok: false, code: "invalid_input" });
    expect(state.cookieSets).toEqual([]);
    expect(await count("staff_sessions", demo.restaurantId)).toBe(before);
  });

  it.each(extras)("reset rejects extra field %o: nothing is reset", async (extra) => {
    const before = await count("orders", demo.restaurantId);
    expect(before).toBeGreaterThan(0);
    expect(await resetDemoAction(extra)).toEqual({ ok: false, code: "invalid_input" });
    expect(await count("orders", demo.restaurantId)).toBe(before);
  });

  it("the sandbox wizard rejects extra fields (e.g. isDemo, expiresAt, restaurantId)", async () => {
    for (const extra of [{ isDemo: false }, { expiresAt: "2099-01-01" }, { restaurantId: demo.restaurantId }]) {
      const slug = `gf-sbx-${randomSuffix()}`;
      expect(await createSandboxAction({ name: "Teszt", slug, adminPin: "5193", ...extra })).toEqual({ ok: false, code: "invalid_input" });
      expect(await sql`select 1 from public.restaurants where slug = ${slug}`).toHaveLength(0);
    }
  });

  it("rejects a role outside the staff roles", async () => {
    expect(await demoQuickLoginAction({ role: "owner" })).toEqual({ ok: false, code: "invalid_input" });
    expect(await demoQuickLoginAction(null)).toEqual({ ok: false, code: "invalid_input" });
  });
});

describe("quick login", () => {
  it("signs in as the demo tenant's staff member of that role and redirects to that surface", async () => {
    await expect(demoQuickLoginAction({ role: "kitchen" })).rejects.toThrow(`REDIRECT:/r/${demo.slug}/staff/kitchen`);
    const cookie = state.cookieSets.find((entry) => entry.name === "gf_staff");
    expect(cookie).toBeDefined();
    const auth = await authenticateStaff({ slug: demo.slug, token: cookie!.value, roles: ["kitchen"] });
    expect(auth.ok && auth.identity.staffId).toBe(demo.staff.kitchen.id);
  });

  it("works only while the tenant is a demo (checked server-side)", async () => {
    await sql`update public.restaurants set is_demo = false where id = ${demo.restaurantId}`;
    try {
      expect(await demoQuickLoginAction({ role: "admin" })).toEqual({ ok: false, code: "unavailable" });
      expect(await resetDemoAction({})).toEqual({ ok: false, code: "unavailable" });
      expect(await getDemoLauncher()).toEqual({ available: false });
      expect(state.cookieSets).toEqual([]);
      expect(await count("orders", demo.restaurantId)).toBeGreaterThan(0);
    } finally {
      await sql`update public.restaurants set is_demo = true where id = ${demo.restaurantId}`;
    }
  });

  it("never signs in to a production tenant, even if the constant pointed at one", async () => {
    state.demoSlug = production.slug;
    expect(await demoQuickLoginAction({ role: "admin" })).toEqual({ ok: false, code: "unavailable" });
    expect(await count("staff_sessions", production.restaurantId)).toBe(0);
  });
});

describe("demo reset", () => {
  it(`resets the demo tenant and is rate limited (${DEMO_RESET_MAX} per 10 minutes per IP)`, async () => {
    for (let i = 0; i < DEMO_RESET_MAX; i++) {
      expect(await resetDemoAction({})).toEqual({ ok: true });
    }
    expect(await count("orders", demo.restaurantId)).toBe(0);
    const launcher = await getDemoLauncher();
    expect(launcher.available && launcher.table1Path).toBe(`/r/${demo.slug}/t/${demo.tables[0].qrToken}`);

    const limited = await resetDemoAction({});
    expect(limited.ok).toBe(false);
    expect(!limited.ok && limited.code).toBe("rate_limited");
    freshIp();
    expect(await resetDemoAction({})).toEqual({ ok: true });
  });
});

describe("sandbox wizard", () => {
  it("validates slug and PIN before creating anything", async () => {
    expect(await createSandboxAction({ name: "Teszt", slug: "korzo-bisztro", adminPin: "5193" })).toEqual({
      ok: false,
      code: "slug_reserved",
    });
    expect(await createSandboxAction({ name: "Teszt", slug: "-rossz-", adminPin: "5193" })).toEqual({ ok: false, code: "slug_format" });
    expect(await createSandboxAction({ name: "Teszt", slug: `gf-sbx-${randomSuffix()}`, adminPin: "1234" })).toEqual({
      ok: false,
      code: "pin_trivial",
    });
    expect(await createSandboxAction({ name: "Teszt", slug: `gf-sbx-${randomSuffix()}`, adminPin: "12a4" })).toEqual({
      ok: false,
      code: "invalid_input",
    });
  });

  it("creates at most 3 sandboxes per hour per IP; a taken slug is reported", async () => {
    const first = `gf-sbx-${randomSuffix()}`;
    const second = `gf-sbx-${randomSuffix()}`;
    sandboxSlugs.push(first, second);
    expect((await createSandboxAction({ name: "Első Teszt", slug: first, adminPin: "5193" })).ok).toBe(true);
    expect((await createSandboxAction({ name: "Második Teszt", slug: second, adminPin: "5193" })).ok).toBe(true);
    expect(await createSandboxAction({ name: "Ütköző", slug: first, adminPin: "5193" })).toEqual({ ok: false, code: "slug_taken" });
    const limited = await createSandboxAction({ name: "Negyedik", slug: `gf-sbx-${randomSuffix()}`, adminPin: "5193" });
    expect(!limited.ok && limited.code).toBe("rate_limited");
  });

  it("isolates the sandbox from the demo tenant and vice versa", async () => {
    const slug = `gf-sbx-${randomSuffix()}`;
    sandboxSlugs.push(slug);
    const result = await createSandboxAction({ name: "Elszigetelt Teszt", slug, adminPin: "5193" });
    if (!result.ok) throw new Error(`sandbox not created: ${result.code}`);
    const [sandbox] = await sql<{ id: string }[]>`select id from public.restaurants where slug = ${slug}`;
    const [sandboxAdmin] = await sql<{ id: string }[]>`select id from public.staff_users where restaurant_id = ${sandbox.id}`;

    // Sessions: a sandbox login never opens the demo tenant, and the other way round.
    const sandboxLogin = await createStaffSession(sandbox.id, sandboxAdmin.id);
    const demoLogin = await createStaffSession(demo.restaurantId, demo.staff.admin.id);
    expect(await authenticateStaff({ slug: demo.slug, token: sandboxLogin.token, roles: ["admin"] })).toEqual({
      ok: false,
      reason: "tenant_mismatch",
    });
    expect(await authenticateStaff({ slug, token: demoLogin.token, roles: ["admin"] })).toEqual({ ok: false, reason: "tenant_mismatch" });
    expect((await authenticateStaff({ slug, token: sandboxLogin.token, roles: ["admin"] })).ok).toBe(true);

    // Guest URLs: the sandbox board does not resolve under the demo slug and vice versa.
    const sandboxToken = result.table1Path.split("/").pop()!;
    expect(await findGuestTable(demo.slug, sandboxToken)).toBeNull();
    expect(await findGuestTable(slug, demo.tables[0].qrToken)).toBeNull();
    expect(await findGuestTable(slug, sandboxToken)).not.toBeNull();

    // Admin services never mix rows.
    const names = (menu: Awaited<ReturnType<typeof getAdminMenu>>) => menu.flatMap((category) => category.items.map((item) => item.id));
    const sandboxItems = new Set(names(await getAdminMenu(sandbox.id)));
    const demoItems = new Set(names(await getAdminMenu(demo.restaurantId)));
    expect(sandboxItems.size).toBe(8);
    expect([...sandboxItems].some((id) => demoItems.has(id))).toBe(false);

    const sandboxTables = await getAdminTables(sandbox.id);
    expect(sandboxTables.map((table) => table.qrToken)).toEqual([sandboxToken]);
    expect((await getAdminTables(demo.restaurantId)).some((table) => table.qrToken === sandboxToken)).toBe(false);

    const sandboxEvents = await getEventLog(sandbox.id, parseEventLogQuery({}));
    expect(sandboxEvents.entries.map((entry) => entry.eventType)).toEqual(["session_opened"]);
    const demoEventIds = new Set((await getEventLog(demo.restaurantId, parseEventLogQuery({}))).entries.map((entry) => entry.id));
    expect(sandboxEvents.entries.some((entry) => demoEventIds.has(entry.id))).toBe(false);
    expect(sandboxEvents.staffOptions.map((member) => member.id)).toEqual([sandboxAdmin.id]);

    expect((await getAdminOverview(sandbox.id, "today")).revenueTotalHuf).toBe(0);
  });
});
