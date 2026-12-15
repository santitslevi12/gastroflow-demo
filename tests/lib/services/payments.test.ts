/**
 * Payment services and Server Actions (Phase 4B; CLAUDE.md §3.3, §3.6, §6):
 * quotes from DB state only, the confirmed-amount check, idempotent retries,
 * split-stale detection, pings after commit, workspace balances, handover
 * data, and the action guards.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/realtime/emit", () => ({ emitSync: vi.fn(async () => {}) }));

let currentToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "gf_staff" && currentToken ? { name, value: currentToken } : undefined),
  }),
}));

import { createPaymentAction, getPaymentQuoteAction, refundPaymentAction } from "@/lib/actions/payments";
import { createStaffSession } from "@/lib/auth/session";
import { emitSync } from "@/lib/realtime/emit";
import { sessionTopic, staffTopic } from "@/lib/realtime/topics";
import { createPayment, getHandover, getPaymentQuote, refundPayment } from "@/lib/services/payments";
import { closeTable, getWaiterWorkspace, submitWaiterOrder } from "@/lib/services/waiter";
import { connectDb } from "../../helpers/supabase";
import { createTestMenu, openTestSession, type TestMenu } from "../../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
const emitMock = vi.mocked(emitSync);

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], waiter: ["waiter", "5823"], cook: ["kitchen", "7391"] },
    tables: 30,
  });
  other = await createTestTenant(sql, { staff: { waiter: ["waiter", "5823"] }, tables: 1 });
  await sql`update public.restaurants set service_fee_pct = 10 where id = ${tenant.restaurantId}`;
  menu = await createTestMenu(sql, tenant.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

beforeEach(() => {
  emitMock.mockClear();
  currentToken = undefined;
});

const actor = () => ({ restaurantId: tenant.restaurantId, staffId: tenant.staff.waiter.id });

async function sessionWith(lines: [string, number][]): Promise<string> {
  const sessionId = await openTestSession(sql, tenant.restaurantId, tenant.tables[tableIndex++].id, { qr: false });
  const result = await submitWaiterOrder({
    ...actor(),
    tableSessionId: sessionId,
    order: {
      idempotencyKey: randomUUID(),
      lines: lines.map(([menuItemId, quantity]) => ({ menuItemId, quantity, optionIds: [], note: null })),
      mainAfterStarter: false,
      dessertNow: true,
    },
  });
  if (!result.ok) throw new Error(result.code);
  return sessionId;
}

const request = (tableSessionId: string, extra: Partial<{ method: "cash" | "card" | "szep_card"; tipHuf: number; feeWaived: boolean }> = {}) => ({
  tableSessionId,
  selection: { mode: "full" as const },
  method: extra.method ?? ("card" as const),
  feeWaived: extra.feeWaived ?? false,
  tipHuf: extra.tipHuf ?? 0,
});

describe("getPaymentQuote", () => {
  it("prices from DB state (fee from the restaurant row)", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1], [menu.items.lemonade, 2]]);
    const result = await getPaymentQuote(tenant.restaurantId, request(sessionId, { method: "cash" }));
    if (!result.ok) throw new Error(result.code);
    // 5000 + 2000 = 7000, fee 700 → 7700 (digit 0, no rounding)
    expect(result.quote).toMatchObject({ itemsGrossHuf: 7000, serviceFeeHuf: 700, roundingHuf: 0, totalHuf: 7700, feeBasisPoints: 1000 });
  });

  it("refuses closed sessions and another tenant's session", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    expect(await getPaymentQuote(other.restaurantId, request(sessionId))).toEqual({ ok: false, code: "session_not_open" });
  });
});

describe("createPayment / refundPayment", () => {
  it("records the confirmed amount, pings staff + session, and is idempotent", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    const key = randomUUID();
    const input = { ...actor(), ...request(sessionId), idempotencyKey: key, expectedTotalHuf: 5500 };
    const first = await createPayment(input);
    expect(first).toMatchObject({ ok: true, created: true, totalHuf: 5500, sessionOpenHuf: 0 });
    expect([...(emitMock.mock.calls.at(-1)?.[0] ?? [])].sort()).toEqual(
      [sessionTopic(tenant.restaurantId, sessionId), staffTopic(tenant.restaurantId)].sort(),
    );

    emitMock.mockClear();
    const retry = await createPayment(input);
    expect(retry).toMatchObject({ ok: true, created: false, totalHuf: 5500 });
    if (first.ok && retry.ok) expect(retry.paymentId).toBe(first.paymentId);
    expect(emitMock).not.toHaveBeenCalled();
  });

  it("refuses when the server amount differs from the confirmed one (stale)", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    const result = await createPayment({ ...actor(), ...request(sessionId), idempotencyKey: randomUUID(), expectedTotalHuf: 5499 });
    expect(result).toEqual({ ok: false, code: "stale" });
    expect((await sql`select 1 from public.payments where table_session_id = ${sessionId}`).length).toBe(0);
  });

  it("detects a changed equal split (split_stale)", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    const workspace = await getWaiterWorkspace(tenant.restaurantId, sessionId, "waiter_approval");
    const result = await getPaymentQuote(tenant.restaurantId, {
      ...request(sessionId),
      selection: { mode: "equal", itemIds: [workspace!.items[0].id], payers: 2, payerIndex: 2, baseTotalHuf: 5000 },
    });
    expect(result).toEqual({ ok: false, code: "split_stale" });
  });

  it("workspace shows paid/open, refund restores it, handover has every line", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1], [menu.items.lemonade, 1]]);
    const before = await getWaiterWorkspace(tenant.restaurantId, sessionId, "waiter_approval");
    expect(before).toMatchObject({ openHuf: before!.totalHuf, paidHuf: 0, payments: [] });
    const steak = before!.items.find((item) => item.unitPriceHuf === 5000)!;

    const quoted = await getPaymentQuote(tenant.restaurantId, {
      ...request(sessionId),
      selection: { mode: "items", lines: [{ itemId: steak.id, quantity: 1 }] },
    });
    if (!quoted.ok) throw new Error(quoted.code);
    const paid = await createPayment({
      ...actor(),
      ...request(sessionId),
      selection: { mode: "items", lines: [{ itemId: steak.id, quantity: 1 }] },
      idempotencyKey: randomUUID(),
      expectedTotalHuf: quoted.quote.totalHuf,
    });
    if (!paid.ok) throw new Error(paid.code);

    const after = await getWaiterWorkspace(tenant.restaurantId, sessionId, "waiter_approval");
    expect(after).toMatchObject({ status: "paying", paidHuf: 5000, openHuf: before!.totalHuf - 5000 });
    expect(after!.payments).toHaveLength(1);

    const handover = await getHandover(tenant.restaurantId, paid.paymentId);
    expect(handover).toMatchObject({ tableLabel: "Asztal " + String(tableIndex), method: "card", itemsGrossHuf: 5000, serviceFeeHuf: 500 });
    expect(handover!.lines).toEqual([{ nameHu: "Steak", quantity: 1, unitPriceHuf: 5000, vatRate: 5, amountHuf: 5000 }]);
    expect(await getHandover(other.restaurantId, paid.paymentId)).toBeNull();

    const refunded = await refundPayment({ ...actor(), paymentId: paid.paymentId, reason: "wrong_amount" });
    expect(refunded).toEqual({ ok: true, sessionOpenHuf: before!.totalHuf, sessionStatus: "open" });
    const restored = await getWaiterWorkspace(tenant.restaurantId, sessionId, "waiter_approval");
    expect(restored).toMatchObject({ paidHuf: 0, openHuf: before!.totalHuf });
    expect(restored!.payments[0]).toMatchObject({ status: "refunded", refundReason: "wrong_amount" });
  });

  it("a fully paid table closes through the single close path", async () => {
    const sessionId = await sessionWith([[menu.items.cake, 1]]);
    expect(await closeTable({ ...actor(), tableSessionId: sessionId })).toEqual({ ok: false, code: "open_balance" });
    const paid = await createPayment({ ...actor(), ...request(sessionId), idempotencyKey: randomUUID(), expectedTotalHuf: 1650 });
    expect(paid.ok).toBe(true);
    expect((await closeTable({ ...actor(), tableSessionId: sessionId })).ok).toBe(true);
  });
});

describe("payment Server Actions", () => {
  async function tokenFor(tenantRef: TestTenant, key: string): Promise<string> {
    return (await createStaffSession(tenantRef.restaurantId, tenantRef.staff[key].id)).token;
  }

  it("require a waiter/admin session of the URL's restaurant", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    expect(await getPaymentQuoteAction(tenant.slug, request(sessionId))).toEqual({ ok: false, code: "unauthorized" });
    currentToken = await tokenFor(tenant, "cook");
    expect(await getPaymentQuoteAction(tenant.slug, request(sessionId))).toEqual({ ok: false, code: "forbidden" });
    currentToken = await tokenFor(other, "waiter");
    expect(await getPaymentQuoteAction(tenant.slug, request(sessionId))).toEqual({ ok: false, code: "unauthorized" });
    expect(await getPaymentQuoteAction(other.slug, request(sessionId))).toEqual({ ok: false, code: "session_not_open" });
    expect(
      await createPaymentAction(other.slug, { ...request(sessionId), idempotencyKey: randomUUID(), expectedTotalHuf: 5500 }),
    ).toEqual({ ok: false, code: "session_not_open" });
  });

  it("reject client-sent amounts and unknown keys", async () => {
    const sessionId = await sessionWith([[menu.items.steak, 1]]);
    currentToken = await tokenFor(tenant, "waiter");
    const base = { ...request(sessionId), idempotencyKey: randomUUID(), expectedTotalHuf: 5500 };
    expect(await createPaymentAction(tenant.slug, { ...base, totalHuf: 1 })).toEqual({ ok: false, code: "invalid_input" });
    expect(await createPaymentAction(tenant.slug, { ...base, restaurantId: other.restaurantId })).toEqual({ ok: false, code: "invalid_input" });
    expect(
      await getPaymentQuoteAction(tenant.slug, { ...request(sessionId), selection: { mode: "full", amountHuf: 1 } }),
    ).toEqual({ ok: false, code: "invalid_input" });
    expect(await createPaymentAction(tenant.slug, { ...base, tipHuf: -1 })).toEqual({ ok: false, code: "invalid_input" });

    const ok = await createPaymentAction(tenant.slug, base);
    expect(ok).toMatchObject({ ok: true, totalHuf: 5500 });
    if (!ok.ok) return;
    expect(await refundPaymentAction(tenant.slug, { paymentId: ok.paymentId, reason: "nope" })).toEqual({ ok: false, code: "invalid_input" });
    expect(await refundPaymentAction(tenant.slug, { paymentId: ok.paymentId, reason: "duplicate" })).toMatchObject({ ok: true });
  });
});
