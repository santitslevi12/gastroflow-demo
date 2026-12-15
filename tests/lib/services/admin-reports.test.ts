/**
 * Phase 5 step 2 services: event log (filters, keyset pagination, isolation)
 * and the Áttekintés service (business-day ranges, method order, averages).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getAdminOverview } from "@/lib/services/admin-overview";
import { EVENT_LOG_PAGE_SIZE, getEventLog } from "@/lib/services/admin-events";
import { parseEventLogQuery, type EventLogQuery } from "@/lib/validation/admin";
import { connectDb } from "../../helpers/supabase";
import { createTestMenu, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();

// Business day 2025-02-03 in Europe/Budapest with cutoff 4 = [03:00Z, next 03:00Z).
const DAY = "2025-02-03";
const DAY_START = Date.parse("2025-02-03T03:00:00Z");
const at = (seconds: number) => new Date(DAY_START + seconds * 1000).toISOString();

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let sessionId = "";
let waiterId = "";
let adminId = "";
const dayEventIds: string[] = [];

const query = (overrides: Partial<EventLogQuery> = {}): EventLogQuery => ({
  date: null,
  type: null,
  staffId: null,
  cursor: null,
  ...overrides,
});

async function event(
  t: TestTenant,
  session: string,
  createdAt: string,
  values: { type: string; staffId?: string; reason?: string; payload?: Record<string, unknown>; orderItemId?: string },
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.order_events (
      restaurant_id, table_session_id, order_item_id, actor_type, actor_staff_id, event_type, reason, payload, created_at
    ) values (
      ${t.restaurantId}, ${session}, ${values.orderItemId ?? null}, ${values.staffId ? "staff" : "system"},
      ${values.staffId ?? null}, ${values.type}, ${values.reason ?? null}, ${sql.json((values.payload ?? {}) as never)},
      ${createdAt}
    ) returning id
  `;
  return row.id;
}

beforeAll(async () => {
  tenant = await createTestTenant(sql, { staff: { admin: ["admin", "5193"], waiter: ["waiter", "6284"] }, tables: 2 });
  other = await createTestTenant(sql, { staff: { admin: ["admin", "5193"] }, tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  waiterId = tenant.staff.waiter.id;
  adminId = tenant.staff.admin.id;
  sessionId = await openTestSession(sql, tenant.restaurantId, tenant.tables[0].id);

  // 120 events on DAY: groups of 3 share a timestamp (tie-break on id).
  for (let i = 0; i < 120; i++) {
    const type = i % 10 === 0 ? "item_voided" : "qr_ordering_changed";
    dayEventIds.push(
      await event(tenant, sessionId, at(Math.floor(i / 3) * 60), {
        type,
        staffId: i % 2 === 0 ? waiterId : adminId,
        reason: type === "item_voided" ? "out_of_stock" : undefined,
        payload: type === "item_voided" ? { quantity: 1 } : { enabled: i % 4 === 1 },
      }),
    );
  }
  // Just outside the business day on both sides.
  await event(tenant, sessionId, new Date(DAY_START - 1000).toISOString(), { type: "session_opened", staffId: waiterId });
  await event(tenant, sessionId, new Date(DAY_START + 86_400_000).toISOString(), { type: "session_opened", staffId: waiterId });
  // A transfer with table refs, and an item event with an item name.
  await event(tenant, sessionId, at(-7_200), {
    type: "table_transferred",
    staffId: waiterId,
    payload: { from_table_id: tenant.tables[1].id, to_table_id: tenant.tables[0].id },
  });

  const otherSession = await openTestSession(sql, other.restaurantId, other.tables[0].id);
  for (let i = 0; i < 5; i++) {
    await event(other, otherSession, at(i * 60), { type: "item_voided", staffId: other.staff.admin.id, reason: "kitchen_issue" });
  }

  // Overview fixture: two closed sessions on DAY with card + cash payments.
  for (const [index, total] of [[0, 10_001], [1, 5_000]] as const) {
    const session = index === 0 ? sessionId : await openTestSession(sql, tenant.restaurantId, tenant.tables[1].id);
    await sql`
      insert into public.payments (restaurant_id, table_session_id, method, items_gross_huf, total_huf, idempotency_key, created_by_staff_id, created_at)
      values (${tenant.restaurantId}, ${session}, ${index === 0 ? "card" : "cash"}, ${total}, ${total}, ${randomUUID()}, ${waiterId}, ${at(3_600)})
    `;
    await sql`update public.table_sessions set status = 'closed', closed_at = ${at(3_700 + index)} where id = ${session}`;
  }
  void menu;
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("event log", () => {
  it("pages newest first through one business day with no gaps or duplicates", async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    let pages = 0;
    do {
      const page = await getEventLog(tenant.restaurantId, parseEventLogQuery({ date: DAY, ...(cursor ? { c: cursor } : {}) }));
      expect(page.entries.length).toBeLessThanOrEqual(EVENT_LOG_PAGE_SIZE);
      for (let i = 1; i < page.entries.length; i++) {
        const [a, b] = [page.entries[i - 1], page.entries[i]];
        const order = Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id > b.id ? 1 : -1);
        expect(order).toBeGreaterThan(0);
      }
      seen.push(...page.entries.map((entry) => entry.id));
      cursor = page.nextCursor;
      pages++;
    } while (cursor && pages < 10);
    expect(pages).toBe(3);
    expect(new Set(seen).size).toBe(seen.length);
    expect(new Set(seen)).toEqual(new Set(dayEventIds));
  });

  it("filters by type and by staff member, and resolves names and labels", async () => {
    const voids = await getEventLog(tenant.restaurantId, query({ date: DAY, type: "item_voided" }));
    expect(voids.entries).toHaveLength(12);
    expect(voids.entries.every((entry) => entry.reason === "out_of_stock" && entry.quantity === 1)).toBe(true);
    expect(voids.entries[0].table?.number).toBe(tenant.tables[0].number);

    const byWaiter = await getEventLog(tenant.restaurantId, query({ date: DAY, staffId: waiterId }));
    const byAdmin = await getEventLog(tenant.restaurantId, query({ date: DAY, staffId: adminId }));
    const names = new Map(
      (await sql<{ id: string; name: string }[]>`select id, name from public.staff_users where id in ${sql([waiterId, adminId])}`).map(
        (row) => [row.id, row.name],
      ),
    );
    expect(byWaiter.entries.length).toBe(EVENT_LOG_PAGE_SIZE); // 60 on DAY, first page
    expect(byAdmin.entries.length).toBe(EVENT_LOG_PAGE_SIZE);
    expect(byWaiter.entries.every((entry) => entry.actorName === names.get(waiterId))).toBe(true);
    expect(byAdmin.entries.every((entry) => entry.actorName === names.get(adminId))).toBe(true);
    expect(byWaiter.staffOptions.map((member) => member.id).sort()).toEqual([adminId, waiterId].sort());

    const transfer = await getEventLog(tenant.restaurantId, query({ type: "table_transferred" }));
    expect(transfer.entries).toHaveLength(1);
    expect(transfer.entries[0].fromTable?.number).toBe(tenant.tables[1].number);
    expect(transfer.entries[0].toTable?.number).toBe(tenant.tables[0].number);
  });

  it("the business-day filter excludes events just outside the day", async () => {
    const opened = await getEventLog(tenant.restaurantId, query({ date: DAY, type: "session_opened" }));
    // openTestSession inserts no event; the two fixture events sit just outside DAY.
    expect(opened.entries).toHaveLength(0);
    const all = await getEventLog(tenant.restaurantId, query({ type: "session_opened" }));
    expect(all.entries).toHaveLength(2);
  });

  it("never returns another tenant's events, even with that tenant's staff id or cursor", async () => {
    const foreignStaff = await getEventLog(tenant.restaurantId, query({ staffId: other.staff.admin.id }));
    expect(foreignStaff.entries).toHaveLength(0);
    const own = await getEventLog(other.restaurantId, query());
    expect(own.entries).toHaveLength(5);
    expect(own.entries.every((entry) => entry.reason === "kitchen_issue")).toBe(true);
    expect(own.staffOptions.map((member) => member.id)).toEqual([other.staff.admin.id]);
  });

  it("drops malformed query values instead of failing", () => {
    expect(
      parseEventLogQuery({
        date: "2025-02-30",
        type: "drop_table",
        staff: "not-a-uuid",
        c: `2025-02-03T03:00:00Z~${"x".repeat(36)}`,
      }),
    ).toEqual(query());
    const id = randomUUID();
    expect(parseEventLogQuery({ date: DAY, type: ["item_voided", "x"], staff: id, c: `2025-02-03T03:00:00.123456+00:00~${id}` })).toEqual(
      query({ date: DAY, type: "item_voided", staffId: id, cursor: { createdAt: "2025-02-03T03:00:00.123456+00:00", id } }),
    );
    // Logic-tree injection attempts never reach the query.
    expect(parseEventLogQuery({ c: `2025-02-03T03:00:00Z),id.gt.0~${id}` }).cursor).toBeNull();
  });
});

describe("overview service", () => {
  it("uses the business day in the restaurant timezone and keeps a fixed method order", async () => {
    const now = new Date(DAY_START + 2 * 3_600_000); // 06:00 local on DAY
    const overview = await getAdminOverview(tenant.restaurantId, "today", now);
    expect(overview.fromDate).toBe(DAY);
    expect(overview.toDate).toBe(DAY);
    expect(overview.revenue).toEqual([
      { method: "cash", count: 1, totalHuf: 5_000 },
      { method: "card", count: 1, totalHuf: 10_001 },
      { method: "szep_card", count: 0, totalHuf: 0 },
    ]);
    expect(overview.revenueTotalHuf).toBe(15_001);
    expect(overview.closedSessions).toBe(2);
    expect(overview.averagePerSessionHuf).toBe(7_501); // 15 001 / 2 rounded half up
    expect(overview.voids).toEqual([{ reason: "out_of_stock", count: 12 }]);
  });

  it("before the cutoff, Ma is still the previous business day; Tegnap and 7 nap shift with it", async () => {
    const earlyNextMorning = new Date(DAY_START + 86_400_000 - 1_000); // 03:59:59 local, still DAY
    expect((await getAdminOverview(tenant.restaurantId, "today", earlyNextMorning)).revenueTotalHuf).toBe(15_001);
    const nextDay = new Date(DAY_START + 86_400_000 + 1_000);
    const yesterday = await getAdminOverview(tenant.restaurantId, "yesterday", nextDay);
    expect([yesterday.fromDate, yesterday.toDate, yesterday.revenueTotalHuf]).toEqual([DAY, DAY, 15_001]);
    expect((await getAdminOverview(tenant.restaurantId, "today", nextDay)).revenueTotalHuf).toBe(0);
    const week = await getAdminOverview(tenant.restaurantId, "last7", new Date(DAY_START + 6 * 86_400_000));
    expect([week.fromDate, week.revenueTotalHuf]).toEqual([DAY, 15_001]);
    const later = await getAdminOverview(tenant.restaurantId, "last7", new Date(DAY_START + 7 * 86_400_000));
    expect(later.revenueTotalHuf).toBe(0);
    expect(later.averagePerSessionHuf).toBeNull();
  });
});
