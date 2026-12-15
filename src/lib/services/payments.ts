import "server-only";

import { hu } from "@/lib/i18n/hu";
import {
  buildPaymentQuote,
  pctToBasisPoints,
  type PaymentMethod,
  type QuoteLine,
  type VatGroup,
  type VatRate,
} from "@/lib/money/calculator";
import { emitSync } from "@/lib/realtime/emit";
import { sessionTopic, staffTopic } from "@/lib/realtime/topics";
import { gfCodeOf } from "@/lib/services/errors";
import { getAdminClient } from "@/lib/supabase/admin";
import type { CreatePaymentInput, QuoteRequest, RefundInput } from "@/lib/validation/payments";
import type {
  HandoverData,
  HandoverLine,
  PaymentResult,
  QuoteActionResult,
  RefundReason,
  RefundResult,
  WaiterActionCode,
  WorkspacePayment,
} from "@/lib/waiter/types";

/**
 * Payments (CLAUDE.md §6, Phase 4B). Every amount is computed by the pure
 * calculator from DB state loaded here; create_payment_tx re-derives and
 * re-validates all of it under row locks. `restaurantId` and `staffId` always
 * come from the verified staff session. Pings (staff + session) after commit.
 */

const ITEM_LIMIT = 1000;

interface Actor {
  restaurantId: string;
  staffId: string;
}

export interface ItemBalance {
  lineGrossHuf: number;
  paidHuf: number;
  openHuf: number;
}

/** open/paid per item of active/completed orders, via the shared SQL definition of "paid". */
export async function loadSessionBalances(restaurantId: string, tableSessionId: string): Promise<Map<string, ItemBalance>> {
  const { data, error } = await getAdminClient().rpc("session_item_balances", {
    p_restaurant_id: restaurantId,
    p_table_session_id: tableSessionId,
  });
  if (error) throw new Error(`session_item_balances failed: ${error.message}`);
  const rows = (data ?? []) as { order_item_id: string; line_gross_huf: number; paid_huf: number; open_huf: number }[];
  return new Map(
    rows.map((row) => [row.order_item_id, { lineGrossHuf: row.line_gross_huf, paidHuf: row.paid_huf, openHuf: row.open_huf }]),
  );
}

export async function listSessionPayments(restaurantId: string, tableSessionId: string): Promise<WorkspacePayment[]> {
  const { data, error } = await getAdminClient()
    .from("payments")
    .select("id, method, status, total_huf, created_at, refund_reason")
    .eq("restaurant_id", restaurantId)
    .eq("table_session_id", tableSessionId)
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`listSessionPayments failed: ${error.message}`);
  return (
    (data ?? []) as {
      id: string;
      method: PaymentMethod;
      status: "completed" | "refunded";
      total_huf: number;
      created_at: string;
      refund_reason: RefundReason | null;
    }[]
  ).map((row) => ({
    id: row.id,
    method: row.method,
    status: row.status,
    totalHuf: row.total_huf,
    createdAt: row.created_at,
    refundReason: row.refund_reason,
  }));
}

interface QuoteContext {
  feeBasisPoints: number;
  lines: QuoteLine[];
}

/** Lines of a live (open/paying) session with their balances; null when the session is not live. */
async function loadQuoteContext(restaurantId: string, tableSessionId: string): Promise<QuoteContext | null> {
  const db = getAdminClient();
  const [restaurant, session] = await Promise.all([
    db.from("restaurants").select("service_fee_pct").eq("id", restaurantId).single(),
    db
      .from("table_sessions")
      .select("id")
      .eq("restaurant_id", restaurantId)
      .eq("id", tableSessionId)
      .in("status", ["open", "paying"])
      .maybeSingle(),
  ]);
  if (restaurant.error) throw new Error(`quote restaurant failed: ${restaurant.error.message}`);
  if (session.error) throw new Error(`quote session failed: ${session.error.message}`);
  if (!session.data) return null;

  const balances = await loadSessionBalances(restaurantId, tableSessionId);
  const ids = [...balances.keys()];
  const lines: QuoteLine[] = [];
  if (ids.length > 0) {
    const { data, error } = await db
      .from("order_items")
      .select("id, name_hu_snapshot, unit_price_huf, vat_rate, quantity, cancelled_quantity, created_at")
      .eq("restaurant_id", restaurantId)
      .eq("table_session_id", tableSessionId)
      .in("id", ids)
      .order("created_at")
      .order("id")
      .limit(ITEM_LIMIT);
    if (error) throw new Error(`quote items failed: ${error.message}`);
    for (const row of (data ?? []) as {
      id: string;
      name_hu_snapshot: string;
      unit_price_huf: number;
      vat_rate: VatRate;
      quantity: number;
      cancelled_quantity: number;
    }[]) {
      const balance = balances.get(row.id);
      if (!balance) continue;
      lines.push({
        itemId: row.id,
        nameHu: row.name_hu_snapshot,
        unitPriceHuf: row.unit_price_huf,
        vatRate: row.vat_rate,
        activeQty: row.quantity - row.cancelled_quantity,
        openHuf: balance.openHuf,
      });
    }
  }
  const pct = (restaurant.data as { service_fee_pct: number | string }).service_fee_pct;
  return { feeBasisPoints: pctToBasisPoints(String(pct)), lines };
}

/** PaymentQuote for a selection, computed from DB state only. */
export async function getPaymentQuote(restaurantId: string, request: QuoteRequest): Promise<QuoteActionResult> {
  const context = await loadQuoteContext(restaurantId, request.tableSessionId);
  if (!context) return { ok: false, code: "session_not_open" };
  const result = buildPaymentQuote({
    lines: context.lines,
    selection: request.selection,
    feeBasisPoints: context.feeBasisPoints,
    feeWaived: request.feeWaived,
    tipHuf: request.tipHuf,
    method: request.method,
  });
  return result.ok ? { ok: true, quote: result.quote } : { ok: false, code: result.code };
}

const GF_TO_CODE: Record<string, WaiterActionCode> = {
  GF_INVALID_INPUT: "invalid_input",
  GF_STAFF_INVALID: "forbidden",
  GF_FORBIDDEN: "forbidden",
  GF_NOT_FOUND: "not_found",
  GF_SESSION_NOT_OPEN: "session_not_open",
  GF_OVERPAY: "overpay",
  GF_PAYMENT_MISMATCH: "payment_mismatch",
  GF_ALREADY_REFUNDED: "already_refunded",
  GF_IDEMPOTENCY_CONFLICT: "idempotency_conflict",
};

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<{ ok: true; row: T } | { ok: false; code: WaiterActionCode }> {
  const { data, error } = await getAdminClient().rpc(fn, args);
  if (error) {
    const code = gfCodeOf(error.message);
    if (code) return { ok: false, code: GF_TO_CODE[code] ?? "unexpected" };
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return { ok: true, row: data as T };
}

function vatToJson(vat: readonly VatGroup[]) {
  return vat.map((group) => ({
    rate: group.rate,
    items_gross_huf: group.itemsGrossHuf,
    service_fee_huf: group.serviceFeeHuf,
    gross_huf: group.grossHuf,
    net_huf: group.netHuf,
    vat_huf: group.vatHuf,
  }));
}

function vatFromJson(value: unknown): VatGroup[] {
  return (Array.isArray(value) ? value : []).map((group: Record<string, number>) => ({
    rate: group.rate as VatRate,
    itemsGrossHuf: group.items_gross_huf,
    serviceFeeHuf: group.service_fee_huf,
    grossHuf: group.gross_huf,
    netHuf: group.net_huf,
    vatHuf: group.vat_huf,
  }));
}

/**
 * Records one payment. A repeated idempotency key returns the payment it
 * already created; otherwise the server quote must equal the amount the waiter
 * confirmed (`expectedTotalHuf`), or the call fails with `stale`.
 */
export async function createPayment(input: Actor & CreatePaymentInput): Promise<PaymentResult> {
  const db = getAdminClient();
  const existing = await db
    .from("payments")
    .select("id, table_session_id, total_huf")
    .eq("restaurant_id", input.restaurantId)
    .eq("idempotency_key", input.idempotencyKey)
    .maybeSingle();
  if (existing.error) throw new Error(`createPayment lookup failed: ${existing.error.message}`);
  if (existing.data) {
    const row = existing.data as { id: string; table_session_id: string; total_huf: number };
    if (row.table_session_id !== input.tableSessionId) return { ok: false, code: "idempotency_conflict" };
    const balances = await loadSessionBalances(input.restaurantId, input.tableSessionId);
    const sessionOpenHuf = [...balances.values()].reduce((acc, balance) => acc + balance.openHuf, 0);
    return { ok: true, paymentId: row.id, created: false, totalHuf: row.total_huf, sessionOpenHuf };
  }

  const quoted = await getPaymentQuote(input.restaurantId, input);
  if (!quoted.ok) return quoted;
  const quote = quoted.quote;
  if (quote.totalHuf !== input.expectedTotalHuf) return { ok: false, code: "stale" };

  const result = await rpc<{ payment_id: string; created: boolean; total_huf: number; session_open_huf: number }>(
    "create_payment_tx",
    {
      p_restaurant_id: input.restaurantId,
      p_staff_id: input.staffId,
      p_table_session_id: input.tableSessionId,
      p_method: quote.method,
      p_idempotency_key: input.idempotencyKey,
      p_allocations: quote.allocations.map((allocation) => ({
        order_item_id: allocation.itemId,
        amount_huf: allocation.amountHuf,
      })),
      p_items_gross_huf: quote.itemsGrossHuf,
      p_service_fee_huf: quote.serviceFeeHuf,
      p_service_fee_waived: quote.serviceFeeWaived,
      p_tip_huf: quote.tipHuf,
      p_rounding_huf: quote.roundingHuf,
      p_total_huf: quote.totalHuf,
      p_vat_breakdown: vatToJson(quote.vat),
    },
  );
  if (!result.ok) return result;
  if (result.row.created) {
    await emitSync([staffTopic(input.restaurantId), sessionTopic(input.restaurantId, input.tableSessionId)]);
  }
  return {
    ok: true,
    paymentId: result.row.payment_id,
    created: result.row.created,
    totalHuf: result.row.total_huf,
    sessionOpenHuf: result.row.session_open_huf,
  };
}

export async function refundPayment(input: Actor & RefundInput): Promise<RefundResult> {
  const result = await rpc<{ table_session_id: string; session_status: "open" | "paying"; session_open_huf: number }>(
    "refund_payment_tx",
    {
      p_restaurant_id: input.restaurantId,
      p_staff_id: input.staffId,
      p_payment_id: input.paymentId,
      p_reason: input.reason,
    },
  );
  if (!result.ok) return result;
  await emitSync([staffTopic(input.restaurantId), sessionTopic(input.restaurantId, result.row.table_session_id)]);
  return { ok: true, sessionOpenHuf: result.row.session_open_huf, sessionStatus: result.row.session_status };
}

/** "Pénztári átadólap" of one payment of this restaurant, or null. */
export async function getHandover(restaurantId: string, paymentId: string): Promise<HandoverData | null> {
  const db = getAdminClient();
  const { data, error } = await db
    .from("payments")
    .select(
      "id, table_session_id, method, status, items_gross_huf, service_fee_huf, service_fee_waived, tip_huf, rounding_huf, total_huf, vat_breakdown, created_at",
    )
    .eq("restaurant_id", restaurantId)
    .eq("id", paymentId)
    .maybeSingle();
  if (error) throw new Error(`getHandover payment failed: ${error.message}`);
  if (!data) return null;
  const payment = data as {
    id: string;
    table_session_id: string;
    method: PaymentMethod;
    status: "completed" | "refunded";
    items_gross_huf: number;
    service_fee_huf: number;
    service_fee_waived: boolean;
    tip_huf: number;
    rounding_huf: number;
    total_huf: number;
    vat_breakdown: unknown;
    created_at: string;
  };

  const [restaurant, session, allocations] = await Promise.all([
    db.from("restaurants").select("name, timezone").eq("id", restaurantId).single(),
    db
      .from("table_sessions")
      .select("tables!inner(number, label)")
      .eq("restaurant_id", restaurantId)
      .eq("id", payment.table_session_id)
      .single(),
    db
      .from("payment_allocations")
      .select("amount_huf, order_items!inner(name_hu_snapshot, unit_price_huf, vat_rate, created_at, id)")
      .eq("restaurant_id", restaurantId)
      .eq("payment_id", paymentId),
  ]);
  if (restaurant.error) throw new Error(`getHandover restaurant failed: ${restaurant.error.message}`);
  if (session.error) throw new Error(`getHandover session failed: ${session.error.message}`);
  if (allocations.error) throw new Error(`getHandover allocations failed: ${allocations.error.message}`);

  const table = (session.data as unknown as { tables: { number: number; label: string | null } }).tables;
  const rows = (allocations.data ?? []) as unknown as {
    amount_huf: number;
    order_items: { name_hu_snapshot: string; unit_price_huf: number; vat_rate: number; created_at: string; id: string };
  }[];
  const lines: HandoverLine[] = rows
    .sort(
      (a, b) =>
        a.order_items.created_at.localeCompare(b.order_items.created_at) || a.order_items.id.localeCompare(b.order_items.id),
    )
    .map((row) => {
      const unit = row.order_items.unit_price_huf;
      return {
        nameHu: row.order_items.name_hu_snapshot,
        quantity: row.amount_huf % unit === 0 ? row.amount_huf / unit : null,
        unitPriceHuf: unit,
        vatRate: row.order_items.vat_rate,
        amountHuf: row.amount_huf,
      };
    });
  const r = restaurant.data as { name: string; timezone: string };

  return {
    paymentId: payment.id,
    restaurantName: r.name,
    timezone: r.timezone,
    tableLabel: table.label ?? hu.kds.tableFallback(table.number),
    createdAt: payment.created_at,
    method: payment.method,
    status: payment.status,
    lines,
    itemsGrossHuf: payment.items_gross_huf,
    serviceFeeHuf: payment.service_fee_huf,
    serviceFeeWaived: payment.service_fee_waived,
    tipHuf: payment.tip_huf,
    roundingHuf: payment.rounding_huf,
    totalHuf: payment.total_huf,
    vat: vatFromJson(payment.vat_breakdown),
  };
}
