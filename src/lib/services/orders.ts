import "server-only";

import { guestItemStatus } from "@/lib/guest/status";
import type { OrderErrorCode, SubmitOrderResult, TableOrder, TableOrdersView } from "@/lib/guest/types";
import { serviceFeeHuf } from "@/lib/money/calculator";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, sessionTopic, staffTopic, type KdsStation } from "@/lib/realtime/topics";
import { GfError, gfCodeOf } from "@/lib/services/errors";
import type { GuestAuth, GuestTableContext } from "@/lib/services/guest-access";
import { getAdminClient } from "@/lib/supabase/admin";
import { orderInputSchema, type OrderInput } from "@/lib/validation/guest";

/**
 * Orders (CLAUDE.md §4, §5). Every order goes through `create_order_tx`;
 * prices, VAT, names, allergens, modifiers, station and course are taken from
 * the database inside that transaction.
 */

/** Per guest session: the real control (CLAUDE.md §3.7). */
export const GUEST_ORDER_MAX_PER_SESSION = 6;
/** Per ip + table: loose backstop (a demo room shares one office IP). */
export const GUEST_ORDER_MAX_PER_IP_TABLE = 40;
export const GUEST_ORDER_WINDOW_SECONDS = 10 * 60;

export interface CreateOrderTxParams {
  restaurantId: string;
  tableSessionId: string;
  source: "guest" | "waiter";
  staffId: string | null;
  guestSessionId: string | null;
  idempotencyKey: string;
  lines: OrderInput["lines"];
  mainAfterStarter: boolean;
  dessertNow: boolean;
}

export interface CreateOrderTxResult {
  orderId: string;
  ticketNo: number;
  status: "pending_approval" | "active";
  created: boolean;
  stations: KdsStation[];
}

/** Calls create_order_tx. Throws GfError for typed DB errors. */
export async function callCreateOrderTx(params: CreateOrderTxParams): Promise<CreateOrderTxResult> {
  const { data, error } = await getAdminClient().rpc("create_order_tx", {
    p_restaurant_id: params.restaurantId,
    p_table_session_id: params.tableSessionId,
    p_source: params.source,
    p_staff_id: params.staffId,
    p_guest_session_id: params.guestSessionId,
    p_idempotency_key: params.idempotencyKey,
    p_items: params.lines.map((line) => ({
      menu_item_id: line.menuItemId,
      quantity: line.quantity,
      option_ids: line.optionIds,
      note: line.note,
    })),
    p_main_after_starter: params.mainAfterStarter,
    p_dessert_now: params.dessertNow,
  });
  if (error) {
    const code = gfCodeOf(error.message);
    if (code) throw new GfError(code, error.message);
    throw new Error(`create_order_tx failed: ${error.message}`);
  }
  const row = data as {
    order_id: string;
    ticket_no: number;
    status: "pending_approval" | "active";
    created: boolean;
    stations: KdsStation[];
  };
  return {
    orderId: row.order_id,
    ticketNo: row.ticket_no,
    status: row.status,
    created: row.created,
    stations: row.stations,
  };
}

/** Topics to ping after an order commit (staff always, KDS only for active orders). */
export function orderSyncTopics(restaurantId: string, tableSessionId: string, result: CreateOrderTxResult): string[] {
  const topics = [staffTopic(restaurantId), sessionTopic(restaurantId, tableSessionId)];
  if (result.status === "active") {
    for (const station of result.stations) topics.push(kdsTopic(restaurantId, station));
  }
  return topics;
}

export type { OrderErrorCode, SubmitOrderResult };

const GF_TO_ORDER_ERROR: Record<string, OrderErrorCode> = {
  GF_SESSION_NOT_OPEN: "session_closed",
  GF_SESSION_NOT_FOUND: "no_access",
  GF_QR_DISABLED: "no_access",
  GF_GUEST_SESSION_INVALID: "no_access",
  GF_NOT_FOUND: "no_access",
  GF_ITEM_NOT_FOUND: "item_unavailable",
  GF_ITEM_UNAVAILABLE: "item_unavailable",
  GF_OPTION_UNAVAILABLE: "option_unavailable",
  GF_OPTION_INVALID: "invalid_selection",
  GF_MODIFIER_SELECTION: "invalid_selection",
  GF_INVALID_PRICE: "invalid_selection",
  GF_INVALID_INPUT: "invalid_selection",
};

export function guestOrderSessionKey(guestSessionId: string): string {
  return `guest-order:session:${guestSessionId}`;
}

export function guestOrderIpTableKey(ip: string, tableId: string): string {
  return `guest-order:ip:${ip}:${tableId}`;
}

async function countAttempt(key: string, max: number): Promise<boolean> {
  const { data, error } = await getAdminClient().rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: GUEST_ORDER_WINDOW_SECONDS,
  });
  if (error) throw new Error(`check_rate_limit failed: ${error.message}`);
  return data === true;
}

async function orderExists(restaurantId: string, idempotencyKey: string): Promise<boolean> {
  const { data, error } = await getAdminClient()
    .from("orders")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("idempotency_key", idempotencyKey)
    .maybeSingle();
  if (error) throw new Error(`orderExists failed: ${error.message}`);
  return data !== null;
}

/**
 * Guest order submit. `input` is untrusted (validated here). A retry with the
 * same idempotency key returns the original order and is not rate-counted.
 */
export async function submitGuestOrder(input: {
  ctx: GuestTableContext;
  auth: GuestAuth;
  order: unknown;
  ip: string;
}): Promise<SubmitOrderResult> {
  const parsed = orderInputSchema.safeParse(input.order);
  if (!parsed.success) return { ok: false, code: "invalid_selection" };
  const { auth, ctx } = input;
  if (auth.kind !== "joined") return { ok: false, code: "no_access" };
  if (!auth.canOrder) return { ok: false, code: "session_closed" };
  const order = parsed.data;

  if (!(await orderExists(ctx.restaurant.id, order.idempotencyKey))) {
    const perSession = await countAttempt(guestOrderSessionKey(auth.guestSessionId), GUEST_ORDER_MAX_PER_SESSION);
    const perIpTable = await countAttempt(guestOrderIpTableKey(input.ip, ctx.table.id), GUEST_ORDER_MAX_PER_IP_TABLE);
    if (!perSession || !perIpTable) return { ok: false, code: "rate_limited" };
  }

  let result: CreateOrderTxResult;
  try {
    result = await callCreateOrderTx({
      restaurantId: ctx.restaurant.id,
      tableSessionId: auth.tableSessionId,
      source: "guest",
      staffId: null,
      guestSessionId: auth.guestSessionId,
      idempotencyKey: order.idempotencyKey,
      lines: order.lines,
      mainAfterStarter: order.mainAfterStarter,
      dessertNow: order.dessertNow,
    });
  } catch (error) {
    if (error instanceof GfError) return { ok: false, code: GF_TO_ORDER_ERROR[error.code] ?? "unexpected" };
    throw error;
  }

  if (result.created) await emitSync(orderSyncTopics(ctx.restaurant.id, auth.tableSessionId, result));
  return { ok: true, ticketNo: result.ticketNo, status: result.status, created: result.created };
}

interface OrderRow {
  id: string;
  ticket_no: number;
  status: TableOrder["status"];
  created_at: string;
}

interface ItemRow {
  id: string;
  order_id: string;
  name_hu_snapshot: string;
  name_en_snapshot: string | null;
  course: string;
  course_status: "held" | "fired";
  item_status: "queued" | "preparing" | "ready" | "served" | "cancelled";
  quantity: number;
  cancelled_quantity: number;
  unit_price_huf: number;
  modifiers_snapshot: { label_hu?: string; label_en?: string | null }[];
  note: string | null;
}

/**
 * "Asztal rendelései": every order of one table session with guest-facing
 * statuses, the running subtotal (rejected orders and cancelled quantities
 * excluded) and the service fee preview.
 */
export async function getTableOrdersView(
  restaurantId: string,
  tableSessionId: string,
  serviceFeeBasisPoints: number,
): Promise<TableOrdersView> {
  const db = getAdminClient();
  const [orders, items] = await Promise.all([
    db
      .from("orders")
      .select("id, ticket_no, status, created_at")
      .eq("restaurant_id", restaurantId)
      .eq("table_session_id", tableSessionId)
      .order("created_at")
      .order("ticket_no"),
    db
      .from("order_items")
      .select(
        "id, order_id, name_hu_snapshot, name_en_snapshot, course, course_status, item_status, quantity, cancelled_quantity, unit_price_huf, modifiers_snapshot, note",
      )
      .eq("restaurant_id", restaurantId)
      .eq("table_session_id", tableSessionId)
      .order("created_at")
      .order("id"),
  ]);
  if (orders.error) throw new Error(`getTableOrdersView orders failed: ${orders.error.message}`);
  if (items.error) throw new Error(`getTableOrdersView items failed: ${items.error.message}`);

  const orderRows = (orders.data ?? []) as OrderRow[];
  const statusByOrder = new Map(orderRows.map((row) => [row.id, row.status]));
  const linesByOrder = new Map<string, TableOrder["lines"]>();
  let subtotalHuf = 0;
  let hasPendingStarter = false;

  for (const item of (items.data ?? []) as ItemRow[]) {
    const orderStatus = statusByOrder.get(item.order_id);
    if (!orderStatus) continue;
    const activeQty = item.quantity - item.cancelled_quantity;
    const counts = orderStatus !== "rejected" && item.item_status !== "cancelled";
    const lineTotalHuf = counts ? activeQty * item.unit_price_huf : 0;
    subtotalHuf += lineTotalHuf;
    if (
      item.course === "starter" &&
      (orderStatus === "pending_approval" || orderStatus === "active") &&
      item.item_status !== "served" &&
      item.item_status !== "cancelled"
    ) {
      hasPendingStarter = true;
    }

    const list = linesByOrder.get(item.order_id) ?? [];
    list.push({
      id: item.id,
      nameHu: item.name_hu_snapshot,
      nameEn: item.name_en_snapshot,
      quantity: item.item_status === "cancelled" ? item.quantity : activeQty,
      unitPriceHuf: item.unit_price_huf,
      lineTotalHuf,
      modifiers: (item.modifiers_snapshot ?? []).map((modifier) => ({
        labelHu: modifier.label_hu ?? "",
        labelEn: modifier.label_en ?? null,
      })),
      note: item.note,
      status: guestItemStatus(orderStatus, { itemStatus: item.item_status, courseStatus: item.course_status }),
    });
    linesByOrder.set(item.order_id, list);
  }

  return {
    orders: orderRows.map((row) => ({
      id: row.id,
      ticketNo: row.ticket_no,
      createdAt: row.created_at,
      status: row.status,
      lines: linesByOrder.get(row.id) ?? [],
    })),
    subtotalHuf,
    serviceFeeHuf: serviceFeeHuf(subtotalHuf, serviceFeeBasisPoints),
    serviceFeeBasisPoints,
    hasPendingStarter,
  };
}
