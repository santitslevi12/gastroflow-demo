/**
 * Payment RPCs (migration 0006, Phase 4B; CLAUDE.md §4, §6, §10 Money):
 * create_payment_tx (idempotency, re-validation of every amount, GF_OVERPAY,
 * concurrency), refund_payment_tx (open balance restored), the shared "paid"
 * definition used by void and close, and waiter orders in a paying session.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  buildPaymentQuote,
  type PaymentMethod,
  type PaymentQuote,
  type QuoteLine,
  type QuoteSelection,
  type VatRate,
} from "@/lib/money/calculator";
import { connectDb, secretClient } from "../helpers/supabase";
import { createTestMenu, insertGuestSession, openTestSession, type TestMenu } from "../helpers/menu";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../helpers/tenant";

const sql = connectDb();
const client = secretClient();

let tenant: TestTenant;
let other: TestTenant;
let menu: TestMenu;
let tableIndex = 0;

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: { admin: ["admin", "5193"], waiter: ["waiter", "5823"], cook: ["kitchen", "7391"] },
    tables: 40,
  });
  other = await createTestTenant(sql, { staff: { waiter: ["waiter", "5823"] }, tables: 1 });
  await sql`update public.restaurants set service_fee_pct = 10, ordering_mode = 'waiter_approval' where id = ${tenant.restaurantId}`;
  menu = await createTestMenu(sql, tenant.restaurantId);
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

type Staff = "admin" | "waiter" | "cook";
const staff = (key: Staff) => tenant.staff[key].id;

type Rpc<T> = { data: T | null; code: string | null };

async function rpc<T = Record<string, unknown>>(fn: string, args: Record<string, unknown>): Promise<Rpc<T>> {
  const { data, error } = await client.rpc(fn, args);
  if (error) return { data: null, code: /GF_[A-Z_]+/.exec(error.message)?.[0] ?? error.message };
  return { data: data as T, code: null };
}

async function newSession(): Promise<string> {
  return openTestSession(sql, tenant.restaurantId, tenant.tables[tableIndex++].id, { qr: true });
}

/** Waiter order (active). Lines: [menuItemId, quantity, optionIds?]. Returns the order id. */
async function order(sessionId: string, lines: [string, number, string[]?][], source: "waiter" | "guest" = "waiter") {
  const guestSessionId = source === "guest" ? await insertGuestSession(sql, tenant.restaurantId, sessionId) : null;
  return rpc<{ order_id: string; status: string }>("create_order_tx", {
    p_restaurant_id: tenant.restaurantId,
    p_table_session_id: sessionId,
    p_source: source,
    p_staff_id: source === "waiter" ? staff("waiter") : null,
    p_guest_session_id: guestSessionId,
    p_idempotency_key: randomUUID(),
    p_items: lines.map(([id, quantity, options]) => ({ menu_item_id: id, quantity, option_ids: options ?? [] })),
    p_main_after_starter: false,
    p_dessert_now: true,
  });
}

async function quoteLines(sessionId: string): Promise<QuoteLine[]> {
  const rows = await sql<{ id: string; unit_price_huf: number; vat_rate: number; active: number; open_huf: number }[]>`
    select oi.id, oi.unit_price_huf, oi.vat_rate, oi.quantity - oi.cancelled_quantity as active, b.open_huf
      from public.session_item_balances(${tenant.restaurantId}, ${sessionId}) b
      join public.order_items oi on oi.id = b.order_item_id
     order by oi.created_at, oi.id
  `;
  return rows.map((row) => ({
    itemId: row.id,
    nameHu: row.id,
    unitPriceHuf: row.unit_price_huf,
    vatRate: row.vat_rate as VatRate,
    activeQty: row.active,
    openHuf: row.open_huf,
  }));
}

async function quote(
  sessionId: string,
  selection: QuoteSelection = { mode: "full" },
  options: { method?: PaymentMethod; tipHuf?: number; feeWaived?: boolean } = {},
): Promise<PaymentQuote> {
  const result = buildPaymentQuote({
    lines: await quoteLines(sessionId),
    selection,
    feeBasisPoints: 1000,
    feeWaived: options.feeWaived ?? false,
    tipHuf: options.tipHuf ?? 0,
    method: options.method ?? "card",
  });
  if (!result.ok) throw new Error(result.code);
  return result.quote;
}

function argsFor(sessionId: string, q: PaymentQuote, key = randomUUID(), who: Staff = "waiter") {
  return {
    p_restaurant_id: tenant.restaurantId,
    p_staff_id: staff(who),
    p_table_session_id: sessionId,
    p_method: q.method,
    p_idempotency_key: key,
    p_allocations: q.allocations.map((a) => ({ order_item_id: a.itemId, amount_huf: a.amountHuf })),
    p_items_gross_huf: q.itemsGrossHuf,
    p_service_fee_huf: q.serviceFeeHuf,
    p_service_fee_waived: q.serviceFeeWaived,
    p_tip_huf: q.tipHuf,
    p_rounding_huf: q.roundingHuf,
    p_total_huf: q.totalHuf,
    p_vat_breakdown: q.vat.map((g) => ({
      rate: g.rate,
      items_gross_huf: g.itemsGrossHuf,
      service_fee_huf: g.serviceFeeHuf,
      gross_huf: g.grossHuf,
      net_huf: g.netHuf,
      vat_huf: g.vatHuf,
    })),
  };
}

type PayResult = { payment_id: string; created: boolean; total_huf: number; session_status: string; session_open_huf: number };
const pay = (args: Record<string, unknown>) => rpc<PayResult>("create_payment_tx", args);

async function sessionStatus(sessionId: string): Promise<string> {
  const [row] = await sql<{ status: string }[]>`select status from public.table_sessions where id = ${sessionId}`;
  return row.status;
}

async function openOf(sessionId: string): Promise<number> {
  const [row] = await sql<{ open: number }[]>`
    select coalesce(sum(open_huf), 0)::int as open from public.session_item_balances(${tenant.restaurantId}, ${sessionId})
  `;
  return row.open;
}

async function itemOf(orderId: string, menuItemId: string): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    select id from public.order_items where order_id = ${orderId} and menu_item_id = ${menuItemId}
  `;
  return row.id;
}

async function itemIds(orderId: string): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`select id from public.order_items where order_id = ${orderId} order by created_at, id`;
  return rows.map((row) => row.id);
}

describe("create_payment_tx", () => {
  it("records a full-table payment with allocations, VAT breakdown, paying status and an event", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.soup, 2], [menu.items.beer, 1, [menu.options.large]]]);
    const q = await quote(sessionId);
    expect(q.itemsGrossHuf).toBe(2 * 2000 + 1500);

    const result = await pay(argsFor(sessionId, q));
    expect(result.code).toBeNull();
    expect(result.data).toMatchObject({ created: true, total_huf: q.totalHuf, session_status: "paying", session_open_huf: 0 });

    const [payment] = await sql<{ status: string; items_gross_huf: number; service_fee_huf: number; total_huf: number; vat_breakdown: unknown }[]>`
      select status, items_gross_huf, service_fee_huf, total_huf, vat_breakdown from public.payments where id = ${result.data!.payment_id}
    `;
    expect(payment).toMatchObject({ status: "completed", items_gross_huf: 5500, service_fee_huf: 550, total_huf: 6050 });
    expect(payment.vat_breakdown).toEqual([
      { rate: 5, items_gross_huf: 4000, service_fee_huf: 400, gross_huf: 4400, net_huf: 4190, vat_huf: 210 },
      { rate: 27, items_gross_huf: 1500, service_fee_huf: 150, gross_huf: 1650, net_huf: 1299, vat_huf: 351 },
    ]);
    const allocations = await sql`select 1 from public.payment_allocations where payment_id = ${result.data!.payment_id}`;
    expect(allocations.length).toBe(2);
    expect(await sessionStatus(sessionId)).toBe("paying");
    const events = await sql<{ event_type: string; payload: { total_huf: number } }[]>`
      select event_type, payload from public.order_events where table_session_id = ${sessionId} and event_type = 'payment_created'
    `;
    expect(events).toHaveLength(1);
    expect(events[0].payload.total_huf).toBe(6050);
  });

  it("accepts cash rounding and tip exactly as computed", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.pork, 1, [menu.options.salad]], [menu.items.lemonade, 1]]); // 4300 + 1000
    const q = await quote(sessionId, { mode: "full" }, { method: "cash", tipHuf: 333 });
    // 5300 + 530 + 333 = 6163 → digit 3 → +2
    expect(q).toMatchObject({ payableHuf: 6163, roundingHuf: 2, totalHuf: 6165 });
    const result = await pay(argsFor(sessionId, q));
    expect(result.code).toBeNull();
  });

  it("is idempotent: the same key returns the same payment; on another session it conflicts", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    const q = await quote(sessionId);
    const key = randomUUID();
    const first = await pay(argsFor(sessionId, q, key));
    const second = await pay(argsFor(sessionId, q, key));
    expect(first.code).toBeNull();
    expect(second.data).toMatchObject({ payment_id: first.data!.payment_id, created: false });
    const rows = await sql`select 1 from public.payments where table_session_id = ${sessionId}`;
    expect(rows.length).toBe(1);

    const otherSession = await newSession();
    await order(otherSession, [[menu.items.steak, 1]]);
    const conflict = await pay(argsFor(otherSession, await quote(otherSession), key));
    expect(conflict.code).toBe("GF_IDEMPOTENCY_CONFLICT");
  });

  it("rejects over-allocation, foreign items, pending and cancelled items", async () => {
    const sessionId = await newSession();
    const orderId = (await order(sessionId, [[menu.items.steak, 1], [menu.items.cake, 1]])).data!.order_id;
    const q = await quote(sessionId);
    const over = argsFor(sessionId, q);
    over.p_allocations[0].amount_huf += 1;
    expect((await pay(over)).code).toBe("GF_OVERPAY");

    const foreignSession = await newSession();
    await order(foreignSession, [[menu.items.steak, 1]]);
    const foreign = argsFor(sessionId, await quote(foreignSession));
    expect((await pay(foreign)).code).toBe("GF_NOT_FOUND");

    const pendingSession = await newSession();
    const pending = await order(pendingSession, [[menu.items.lemonade, 1]], "guest");
    expect(pending.data!.status).toBe("pending_approval");
    const [pendingItem] = await itemIds(pending.data!.order_id);
    const pendingArgs = argsFor(pendingSession, q);
    pendingArgs.p_allocations = [{ order_item_id: pendingItem, amount_huf: 1000 }];
    expect((await pay(pendingArgs)).code).toBe("GF_OVERPAY");

    const cakeId = await itemOf(orderId, menu.items.cake);
    const voided = await rpc("void_order_item_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_item_id: cakeId,
      p_quantity: 1,
      p_reason: "guest_request",
      p_expected_version: null,
    });
    expect(voided.code).toBeNull();
    // The stale quote still allocates to the now-cancelled cake.
    expect((await pay(argsFor(sessionId, q))).code).toBe("GF_OVERPAY");
  });

  it.each([
    ["items gross", (a: ReturnType<typeof argsFor>) => ({ ...a, p_items_gross_huf: a.p_items_gross_huf - 1 })],
    ["service fee", (a: ReturnType<typeof argsFor>) => ({ ...a, p_service_fee_huf: a.p_service_fee_huf + 1, p_total_huf: a.p_total_huf + 1 })],
    ["waived fee kept", (a: ReturnType<typeof argsFor>) => ({ ...a, p_service_fee_waived: true })],
    ["rounding on card", (a: ReturnType<typeof argsFor>) => ({ ...a, p_rounding_huf: 1, p_total_huf: a.p_total_huf + 1 })],
    ["total", (a: ReturnType<typeof argsFor>) => ({ ...a, p_total_huf: a.p_total_huf - 1 })],
    [
      "VAT breakdown",
      (a: ReturnType<typeof argsFor>) => ({
        ...a,
        p_vat_breakdown: a.p_vat_breakdown.map((g) => ({ ...g, net_huf: g.net_huf + 1, vat_huf: g.vat_huf - 1 })),
      }),
    ],
  ])("rejects a tampered %s (GF_PAYMENT_MISMATCH)", async (_label, tamper) => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.soup, 1], [menu.items.beer, 1, [menu.options.small]]]);
    const result = await pay(tamper(argsFor(sessionId, await quote(sessionId))));
    expect(result.code).toBe("GF_PAYMENT_MISMATCH");
    expect(await openOf(sessionId)).toBe(2000 + 900);
  });

  it("allows admin and waiter only, and only staff of the tenant", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    const q = await quote(sessionId);
    expect((await pay(argsFor(sessionId, q, randomUUID(), "cook"))).code).toBe("GF_FORBIDDEN");
    expect((await pay({ ...argsFor(sessionId, q), p_staff_id: other.staff.waiter.id })).code).toBe("GF_STAFF_INVALID");
    expect((await pay({ ...argsFor(sessionId, q), p_restaurant_id: other.restaurantId, p_staff_id: other.staff.waiter.id })).code).toBe(
      "GF_NOT_FOUND",
    );
    expect((await pay(argsFor(sessionId, q, randomUUID(), "admin"))).code).toBeNull();
  });

  it("concurrent payments for the same last open amount: exactly one succeeds", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    const q = await quote(sessionId);
    const results = await Promise.all([pay(argsFor(sessionId, q)), pay(argsFor(sessionId, q)), pay(argsFor(sessionId, q))]);
    expect(results.filter((r) => r.code === null)).toHaveLength(1);
    expect(results.filter((r) => r.code === "GF_OVERPAY")).toHaveLength(2);
    const [row] = await sql<{ paid: number }[]>`
      select coalesce(sum(pa.amount_huf), 0)::int as paid from public.payment_allocations pa
        join public.payments p on p.id = pa.payment_id where p.table_session_id = ${sessionId}
    `;
    expect(row.paid).toBe(5000);
  });

  it("settles an equal split over three payers exactly", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.soup, 2], [menu.items.beer, 1, [menu.options.large]]]); // 4000 + 1500
    const ids = (await quoteLines(sessionId)).map((line) => line.itemId);
    const totals: number[] = [];
    for (let payerIndex = 1; payerIndex <= 3; payerIndex++) {
      const q = await quote(sessionId, { mode: "equal", itemIds: ids, payers: 3, payerIndex, baseTotalHuf: 5500 });
      totals.push(q.itemsGrossHuf);
      expect((await pay(argsFor(sessionId, q))).code).toBeNull();
    }
    expect(totals).toEqual([1833, 1833, 1834]);
    expect(await openOf(sessionId)).toBe(0);
  });
});

describe("refund_payment_tx", () => {
  it("restores the open balance, returns the session to open, and refuses a second refund", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    const paid = await pay(argsFor(sessionId, await quote(sessionId)));
    expect(await openOf(sessionId)).toBe(0);

    expect((await rpc("refund_payment_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_payment_id: paid.data!.payment_id, p_reason: "xx" })).code).toBe(
      "GF_INVALID_INPUT",
    );
    expect((await rpc("refund_payment_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("cook"), p_payment_id: paid.data!.payment_id, p_reason: "other" })).code).toBe(
      "GF_FORBIDDEN",
    );

    const refunded = await rpc<{ session_status: string; session_open_huf: number }>("refund_payment_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_payment_id: paid.data!.payment_id,
      p_reason: "wrong_method",
    });
    expect(refunded.data).toMatchObject({ session_status: "open", session_open_huf: 5000 });
    expect(await openOf(sessionId)).toBe(5000);
    expect(await sessionStatus(sessionId)).toBe("open");
    const [payment] = await sql<{ status: string; refund_reason: string }[]>`
      select status, refund_reason from public.payments where id = ${paid.data!.payment_id}
    `;
    expect(payment).toEqual({ status: "refunded", refund_reason: "wrong_method" });

    const again = await rpc("refund_payment_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("admin"),
      p_payment_id: paid.data!.payment_id,
      p_reason: "other",
    });
    expect(again.code).toBe("GF_ALREADY_REFUNDED");
  });

  it("keeps the session paying while another completed payment remains", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1], [menu.items.cake, 1]]);
    const lines = await quoteLines(sessionId);
    const steakId = lines.find((line) => line.unitPriceHuf === 5000)!.itemId;
    const cakeId = lines.find((line) => line.unitPriceHuf === 1500)!.itemId;
    const p1 = await pay(argsFor(sessionId, await quote(sessionId, { mode: "items", lines: [{ itemId: steakId, quantity: 1 }] })));
    await pay(argsFor(sessionId, await quote(sessionId, { mode: "items", lines: [{ itemId: cakeId, quantity: 1 }] })));
    const refunded = await rpc<{ session_status: string }>("refund_payment_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_payment_id: p1.data!.payment_id,
      p_reason: "guest_request",
    });
    expect(refunded.data!.session_status).toBe("paying");
    expect(await openOf(sessionId)).toBe(5000);
  });

  it("cannot refund after the table is closed", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.lemonade, 1]]);
    const paid = await pay(argsFor(sessionId, await quote(sessionId)));
    expect((await rpc("close_table_session_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_table_session_id: sessionId })).code).toBeNull();
    const refund = await rpc("refund_payment_tx", {
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_payment_id: paid.data!.payment_id,
      p_reason: "other",
    });
    expect(refund.code).toBe("GF_SESSION_NOT_OPEN");
  });
});

describe("shared definition of paid (void and close)", () => {
  it("void refuses paid quantity and allows it again after a refund", async () => {
    const sessionId = await newSession();
    const orderId = (await order(sessionId, [[menu.items.soup, 2]])).data!.order_id;
    const [soupId] = await itemIds(orderId);
    const paid = await pay(argsFor(sessionId, await quote(sessionId, { mode: "items", lines: [{ itemId: soupId, quantity: 1 }] })));
    const voidArgs = (quantity: number) => ({
      p_restaurant_id: tenant.restaurantId,
      p_staff_id: staff("waiter"),
      p_item_id: soupId,
      p_quantity: quantity,
      p_reason: "guest_request",
      p_expected_version: null,
    });
    expect((await rpc("void_order_item_tx", voidArgs(2))).code).toBe("GF_VOID_PAID");
    await rpc("refund_payment_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_payment_id: paid.data!.payment_id, p_reason: "other" });
    expect((await rpc("void_order_item_tx", voidArgs(2))).code).toBeNull();
    const [row] = await sql<{ paid: number }[]>`select public.order_item_paid_huf(${tenant.restaurantId}, ${soupId}) as paid`;
    expect(row.paid).toBe(0);
  });

  it("close is refused with an open balance and succeeds after full payment", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    await insertGuestSession(sql, tenant.restaurantId, sessionId);
    const close = () => rpc("close_table_session_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_table_session_id: sessionId });
    expect((await close()).code).toBe("GF_OPEN_BALANCE");
    await pay(argsFor(sessionId, await quote(sessionId)));
    expect((await close()).code).toBeNull();
    expect(await sessionStatus(sessionId)).toBe("closed");
    const orders = await sql<{ status: string }[]>`select status from public.orders where table_session_id = ${sessionId}`;
    expect(orders.map((o) => o.status)).toEqual(["completed"]);
    expect((await sql`select 1 from public.guest_sessions where table_session_id = ${sessionId}`).length).toBe(0);
  });

  it("session_item_balances ignores pending and rejected orders", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    await order(sessionId, [[menu.items.cake, 1]], "guest");
    const lines = await quoteLines(sessionId);
    expect(lines.map((line) => line.openHuf)).toEqual([5000]);
  });
});

describe("paying session (decision D6)", () => {
  it("accepts waiter orders, rejects guest orders, and blocks close until the new items are paid", async () => {
    const sessionId = await newSession();
    await order(sessionId, [[menu.items.steak, 1]]);
    await pay(argsFor(sessionId, await quote(sessionId)));
    expect(await sessionStatus(sessionId)).toBe("paying");

    const waiter = await order(sessionId, [[menu.items.cake, 2]]);
    expect(waiter.code).toBeNull();
    expect(waiter.data!.status).toBe("active");

    const guest = await order(sessionId, [[menu.items.lemonade, 1]], "guest");
    expect(guest.code).toBe("GF_SESSION_NOT_OPEN");

    expect(await openOf(sessionId)).toBe(3000);
    const q = await quote(sessionId);
    expect(q.itemsGrossHuf).toBe(3000);

    const close = () => rpc("close_table_session_tx", { p_restaurant_id: tenant.restaurantId, p_staff_id: staff("waiter"), p_table_session_id: sessionId });
    expect((await close()).code).toBe("GF_OPEN_BALANCE");
    expect((await pay(argsFor(sessionId, q))).code).toBeNull();
    expect((await close()).code).toBeNull();
  });
});
