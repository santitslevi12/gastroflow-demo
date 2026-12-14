/**
 * Guest access and ordering services (CLAUDE.md §3.5, §3.7, §3.3):
 * portable-QR access states, gf_guest issuance per ordering mode, session
 * isolation, order/service-call rejection without access, rate limits, the
 * shared "Asztal rendelései" view, and the sync pings sent after commit.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));

import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, sessionTopic, staffTopic } from "@/lib/realtime/topics";
import {
  GUEST_JOIN_MAX,
  GUEST_PIN_MAX_FAILURES,
  guestJoinRateLimitKey,
  joinTable,
  joinWithSessionPin,
  loadGuestTableContext,
  resolveGuestAuth,
  type GuestTableContext,
} from "@/lib/services/guest-access";
import { getGuestSnapshot } from "@/lib/services/guest-snapshot";
import {
  GUEST_ORDER_MAX_PER_IP_TABLE,
  GUEST_ORDER_MAX_PER_SESSION,
  guestOrderIpTableKey,
  submitGuestOrder,
} from "@/lib/services/orders";
import { createGuestServiceCall } from "@/lib/services/service-calls";
import type { OrderInput } from "@/lib/validation/guest";
import { connectDb } from "../../helpers/supabase";
import { closeTestSession, createTestMenu, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
const emitMock = vi.mocked(emitSync);

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;
const ips: string[] = [];
const guestSessionIds: string[] = [];

beforeAll(async () => {
  tenant = await createTestTenant(sql, { tables: 30 });
  other = await createTestTenant(sql, { tables: 1 });
  menu = await createTestMenu(sql, tenant.restaurantId);
  await sql`update public.restaurants set service_fee_pct = 12.5 where id = ${tenant.restaurantId}`;
});

afterAll(async () => {
  const patterns = [
    ...ips.map((ip) => `%${ip}%`),
    ...guestSessionIds.map((id) => `%${id}`),
    ...[tenant, other].flatMap((t) => t?.tables.flatMap((table) => [`%${table.id}`, `%${table.qrToken}`]) ?? []),
  ];
  if (patterns.length > 0) {
    await sql`delete from public.rate_limits where bucket_key like any(${patterns})`;
  }
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

beforeEach(() => {
  emitMock.mockClear();
});

function newIp(): string {
  const ip = `198.51.100.${ips.length + 1}-${randomUUID().slice(0, 8)}`;
  ips.push(ip);
  return ip;
}

async function setMode(mode: "pin_required" | "waiter_approval") {
  await sql`update public.restaurants set ordering_mode = ${mode} where id = ${tenant.restaurantId}`;
}

function nextTable() {
  return tenant.tables[tableIndex++];
}

async function ctxFor(table: { qrToken: string }): Promise<GuestTableContext> {
  const ctx = await loadGuestTableContext(tenant.slug, table.qrToken);
  if (!ctx) throw new Error("table context not found");
  return ctx;
}

/** Joins as a guest (waiter_approval) and returns the cookie token. */
async function join(table: { qrToken: string }, ip = newIp()): Promise<string> {
  const result = await joinTable(await ctxFor(table), ip);
  if (!result.ok) throw new Error(`join failed: ${result.reason}`);
  guestSessionIds.push(result.session.guestSessionId);
  return result.session.token;
}

function order(lines: OrderInput["lines"], key: string = randomUUID()): OrderInput {
  return { idempotencyKey: key, lines, mainAfterStarter: true, dessertNow: false };
}

async function submit(table: { qrToken: string }, token: string | undefined, payload: unknown, ip = newIp()) {
  const ctx = await ctxFor(table);
  const auth = await resolveGuestAuth(ctx, token);
  return submitGuestOrder({ ctx, auth, order: payload, ip });
}

const soup = () => ({ menuItemId: menu.items.soup, quantity: 1, optionIds: [], note: null });

describe("table context", () => {
  it("resolves only a token of an active table of the URL's restaurant", async () => {
    const table = tenant.tables[29];
    expect(await loadGuestTableContext(tenant.slug, table.qrToken)).not.toBeNull();
    expect(await loadGuestTableContext(other.slug, table.qrToken)).toBeNull();
    const last = table.qrToken.slice(-1);
    const unknownToken = `${table.qrToken.slice(0, -1)}${last === "A" ? "B" : "A"}`;
    expect(await loadGuestTableContext(tenant.slug, unknownToken)).toBeNull();
    expect(await loadGuestTableContext(tenant.slug, "short")).toBeNull();
  });

  it("never exposes the session PIN in the context or the snapshot", async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id, { pin: "9753" });
    const ctx = await ctxFor(table);
    const snapshot = await getGuestSnapshot(ctx, await resolveGuestAuth(ctx, undefined));
    expect(JSON.stringify(ctx)).not.toContain("9753");
    expect(JSON.stringify(snapshot)).not.toContain("9753");
  });
});

describe("access states (portable QR board)", () => {
  it("no open session → browse only; snapshot has no table data", async () => {
    const table = nextTable();
    const ctx = await ctxFor(table);
    expect(ctx.liveSession).toBeNull();
    const auth = await resolveGuestAuth(ctx, undefined);
    expect(auth).toEqual({ kind: "browse_only" });
    const snapshot = await getGuestSnapshot(ctx, auth);
    expect(snapshot).toMatchObject({ access: { kind: "browse_only" }, table: null, openCalls: [] });
    expect(snapshot.topics).toEqual({ menu: menuTopic(tenant.restaurantId), session: null });
  });

  it("open session with QR ordering off → browse only, join refused", async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id, { qr: false });
    const ctx = await ctxFor(table);
    expect(await resolveGuestAuth(ctx, undefined)).toEqual({ kind: "browse_only" });
    expect(await joinTable(ctx, newIp())).toEqual({ ok: false, reason: "not_joinable" });
  });

  it("waiter_approval + QR on → joinable; pin_required → pin_needed and join refused", async () => {
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    await setMode("waiter_approval");
    expect(await resolveGuestAuth(await ctxFor(table), undefined)).toEqual({ kind: "joinable", tableSessionId: sessionId });
    await setMode("pin_required");
    const ctx = await ctxFor(table);
    expect(await resolveGuestAuth(ctx, undefined)).toEqual({ kind: "pin_needed", tableSessionId: sessionId });
    expect(await joinTable(ctx, newIp())).toEqual({ ok: false, reason: "not_joinable" });
    await setMode("waiter_approval");
  });
});

describe("waiter_approval: gf_guest on page load, shared table view", () => {
  it("a second device joins without ordering and sees the first device's order", async () => {
    await setMode("waiter_approval");
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    const deviceA = await join(table);
    const deviceB = await join(table);
    expect(deviceA).not.toBe(deviceB);

    const result = await submit(table, deviceA, order([soup(), { menuItemId: menu.items.lemonade, quantity: 2, optionIds: [], note: null }]));
    expect(result).toMatchObject({ ok: true, status: "pending_approval", created: true });

    const ctx = await ctxFor(table);
    const authB = await resolveGuestAuth(ctx, deviceB);
    expect(authB).toMatchObject({ kind: "joined", tableSessionId: sessionId, canOrder: true });
    const snapshot = await getGuestSnapshot(ctx, authB);
    expect(snapshot.access).toEqual({ kind: "joined", canOrder: true });
    expect(snapshot.topics.session).toBe(sessionTopic(tenant.restaurantId, sessionId));
    expect(snapshot.table!.orders).toHaveLength(1);
    expect(snapshot.table!.orders[0].lines.map((line) => line.status)).toEqual(["pending_approval", "pending_approval"]);
    expect(snapshot.table!.subtotalHuf).toBe(2000 + 2 * 1000);
    // 12.5 % of 4000 = 500
    expect(snapshot.table!.serviceFeeHuf).toBe(500);
    expect(snapshot.table!.serviceFeeBasisPoints).toBe(1250);
    expect(snapshot.table!.hasPendingStarter).toBe(true);
  });

  it("pending orders ping staff and the session, never the KDS", async () => {
    await setMode("waiter_approval");
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    await submit(table, token, order([soup()]));
    expect(emitMock).toHaveBeenCalledTimes(1);
    expect(emitMock.mock.calls[0][0]).toEqual([staffTopic(tenant.restaurantId), sessionTopic(tenant.restaurantId, sessionId)]);
  });
});

describe("pin_required: gf_guest only after the session PIN", () => {
  it("wrong PIN is refused, the right PIN issues a guest session; active orders ping the KDS", async () => {
    await setMode("pin_required");
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id, { pin: "4821" });
    const ip = newIp();
    const ctx = await ctxFor(table);
    expect(await joinWithSessionPin(ctx, "1111", ip)).toEqual({ ok: false, reason: "invalid_pin" });
    const ok = await joinWithSessionPin(ctx, "4821", ip);
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    guestSessionIds.push(ok.session.guestSessionId);

    const result = await submit(table, ok.session.token, order([{ menuItemId: menu.items.lemonade, quantity: 1, optionIds: [], note: null }, soup()]));
    expect(result).toMatchObject({ ok: true, status: "active" });
    expect(emitMock.mock.calls[0][0]).toEqual([
      staffTopic(tenant.restaurantId),
      sessionTopic(tenant.restaurantId, sessionId),
      kdsTopic(tenant.restaurantId, "bar"),
      kdsTopic(tenant.restaurantId, "kitchen"),
    ]);
    await setMode("waiter_approval");
  });

  it(`locks out after ${GUEST_PIN_MAX_FAILURES} wrong PINs per ip + QR token, even for the right PIN`, async () => {
    await setMode("pin_required");
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id, { pin: "4821" });
    const ip = newIp();
    const ctx = await ctxFor(table);
    for (let i = 0; i < GUEST_PIN_MAX_FAILURES; i++) {
      expect((await joinWithSessionPin(ctx, "0000", ip)).ok).toBe(false);
    }
    const locked = await joinWithSessionPin(ctx, "4821", ip);
    expect(locked).toMatchObject({ ok: false, reason: "rate_limited" });
    // Another IP is unaffected.
    const elsewhere = await joinWithSessionPin(ctx, "4821", newIp());
    expect(elsewhere.ok).toBe(true);
    if (elsewhere.ok) guestSessionIds.push(elsewhere.session.guestSessionId);
    await setMode("waiter_approval");
  });

  it("refuses the PIN flow in waiter_approval mode", async () => {
    await setMode("waiter_approval");
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    expect(await joinWithSessionPin(await ctxFor(table), "4821", newIp())).toEqual({ ok: false, reason: "unavailable" });
  });
});

describe("session isolation", () => {
  it("a guest cookie for session A cannot read or order on session B", async () => {
    await setMode("waiter_approval");
    const tableA = nextTable();
    const tableB = nextTable();
    await openTestSession(sql, tenant.restaurantId, tableA.id);
    await openTestSession(sql, tenant.restaurantId, tableB.id);
    const tokenA = await join(tableA);
    await submit(tableB, await join(tableB), order([soup()]));

    const ctxB = await ctxFor(tableB);
    const authB = await resolveGuestAuth(ctxB, tokenA);
    expect(authB.kind).toBe("joinable");
    const snapshot = await getGuestSnapshot(ctxB, authB);
    expect(snapshot.table).toBeNull();
    expect(snapshot.topics.session).toBeNull();
    expect(await submit(tableB, tokenA, order([soup()]))).toEqual({ ok: false, code: "no_access" });
  });

  it("a cookie from a closed session does not carry over to the table's next session", async () => {
    const table = nextTable();
    const first = await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    await closeTestSession(sql, first);
    await openTestSession(sql, tenant.restaurantId, table.id);
    expect((await resolveGuestAuth(await ctxFor(table), token)).kind).toBe("joinable");
  });

  it("switching QR ordering off revokes access on the next request (browse only)", async () => {
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    await sql`update public.table_sessions set qr_ordering_enabled = false where id = ${sessionId}`;
    const ctx = await ctxFor(table);
    expect(await resolveGuestAuth(ctx, token)).toEqual({ kind: "browse_only" });
    expect(await submit(table, token, order([soup()]))).toEqual({ ok: false, code: "no_access" });
    expect(await createGuestServiceCall({ ctx, auth: await resolveGuestAuth(ctx, token), reason: "waiter" })).toEqual({
      ok: false,
      code: "no_access",
    });
    // Re-enabling does not resurrect the deleted guest session.
    await sql`update public.table_sessions set qr_ordering_enabled = true where id = ${sessionId}`;
    expect((await resolveGuestAuth(await ctxFor(table), token)).kind).toBe("joinable");
  });
});

describe("order submit", () => {
  it("rejects without a session or without a cookie", async () => {
    const noSession = nextTable();
    expect(await submit(noSession, undefined, order([soup()]))).toEqual({ ok: false, code: "no_access" });
    const open = nextTable();
    await openTestSession(sql, tenant.restaurantId, open.id);
    expect(await submit(open, undefined, order([soup()]))).toEqual({ ok: false, code: "no_access" });
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("a paying session allows viewing and calls but no new orders", async () => {
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    await sql`update public.table_sessions set status = 'paying' where id = ${sessionId}`;
    const ctx = await ctxFor(table);
    const auth = await resolveGuestAuth(ctx, token);
    expect(auth).toMatchObject({ kind: "joined", canOrder: false });
    expect(await submit(table, token, order([soup()]))).toEqual({ ok: false, code: "session_closed" });
    expect(await createGuestServiceCall({ ctx, auth, reason: "bill" })).toEqual({ ok: true, alreadyOpen: false });
  });

  it("rejects payloads with client prices or unknown fields (strict schema)", async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    const tampered = { ...order([soup()]), lines: [{ ...soup(), unitPriceHuf: 1 }] };
    expect(await submit(table, token, tampered)).toEqual({ ok: false, code: "invalid_selection" });
    expect(await submit(table, token, { ...order([soup()]), totalHuf: 1 })).toEqual({ ok: false, code: "invalid_selection" });
  });

  it("maps DB errors: unavailable item and option", async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    expect(await submit(table, token, order([{ menuItemId: menu.items.soldOut, quantity: 1, optionIds: [], note: null }]))).toEqual({
      ok: false,
      code: "item_unavailable",
    });
    expect(
      await submit(table, token, order([{ menuItemId: menu.items.pork, quantity: 1, optionIds: [menu.options.rice], note: null }])),
    ).toEqual({ ok: false, code: "option_unavailable" });
  });

  it(`allows ${GUEST_ORDER_MAX_PER_SESSION} orders per guest session per 10 min; a retry of a sent order is not counted`, async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    const keys: string[] = [];
    for (let i = 0; i < GUEST_ORDER_MAX_PER_SESSION; i++) {
      const key = randomUUID();
      keys.push(key);
      expect((await submit(table, token, order([soup()], key))).ok).toBe(true);
    }
    expect(await submit(table, token, order([soup()]))).toEqual({ ok: false, code: "rate_limited" });
    // Network retry of an order that already went through still returns it.
    expect(await submit(table, token, order([soup()], keys[0]))).toMatchObject({ ok: true, created: false });
    // Another guest at the same table has their own budget.
    expect((await submit(table, await join(table), order([soup()]))).ok).toBe(true);
  });

  it(`the ip + table backstop allows ${GUEST_ORDER_MAX_PER_IP_TABLE} orders per 10 min`, async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    const ip = newIp();
    const key = guestOrderIpTableKey(ip, table.id);
    await sql`
      insert into public.rate_limits (bucket_key, window_start, attempts)
      values (${key}, now(), ${GUEST_ORDER_MAX_PER_IP_TABLE - 1})
    `;
    const token = await join(table);
    expect((await submit(table, token, order([soup()]), ip)).ok).toBe(true);
    expect(await submit(table, token, order([soup()]), ip)).toEqual({ ok: false, code: "rate_limited" });
  });

  it(`joins are limited to ${GUEST_JOIN_MAX} per ip + table per 10 min`, async () => {
    const table = nextTable();
    await openTestSession(sql, tenant.restaurantId, table.id);
    const ip = newIp();
    await sql`
      insert into public.rate_limits (bucket_key, window_start, attempts)
      values (${guestJoinRateLimitKey(ip, table.id)}, now(), ${GUEST_JOIN_MAX})
    `;
    expect(await joinTable(await ctxFor(table), ip)).toEqual({ ok: false, reason: "rate_limited" });
  });
});

describe("service calls", () => {
  it("one open call per reason per session; repeats report 'already open'", async () => {
    const table = nextTable();
    const sessionId = await openTestSession(sql, tenant.restaurantId, table.id);
    const token = await join(table);
    const ctx = await ctxFor(table);
    const auth = await resolveGuestAuth(ctx, token);

    expect(await createGuestServiceCall({ ctx, auth, reason: "waiter" })).toEqual({ ok: true, alreadyOpen: false });
    expect(emitMock.mock.calls[0][0]).toEqual([staffTopic(tenant.restaurantId), sessionTopic(tenant.restaurantId, sessionId)]);
    expect(await createGuestServiceCall({ ctx, auth, reason: "waiter" })).toEqual({ ok: true, alreadyOpen: true });
    expect(await createGuestServiceCall({ ctx, auth, reason: "cutlery" })).toEqual({ ok: true, alreadyOpen: false });
    expect(await createGuestServiceCall({ ctx, auth, reason: "dance" })).toEqual({ ok: false, code: "invalid_reason" });

    const rows = await sql<{ reason: string }[]>`
      select reason from public.service_calls where table_session_id = ${sessionId} and status = 'open' order by reason
    `;
    expect(rows.map((row) => row.reason)).toEqual(["cutlery", "waiter"]);
    expect((await getGuestSnapshot(ctx, auth)).openCalls).toEqual(["waiter", "cutlery"]);
  });

  it("is rejected without a session", async () => {
    const table = nextTable();
    const ctx = await ctxFor(table);
    expect(await createGuestServiceCall({ ctx, auth: await resolveGuestAuth(ctx, undefined), reason: "bill" })).toEqual({
      ok: false,
      code: "no_access",
    });
  });
});
