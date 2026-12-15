import "server-only";

import { generateSessionPin } from "@/lib/auth/session-pin";
import type { Course } from "@/lib/guest/types";
import { hu } from "@/lib/i18n/hu";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, sessionTopic, staffTopic, type KdsStation } from "@/lib/realtime/topics";
import { transitionItem } from "@/lib/services/kds";
import { getMenuAvailability } from "@/lib/services/menu";
import { callCreateOrderTx, orderSyncTopics, type CreateOrderTxResult } from "@/lib/services/orders";
import { GfError, gfCodeOf } from "@/lib/services/errors";
import { listSessionPayments, loadSessionBalances } from "@/lib/services/payments";
import { getAdminClient } from "@/lib/supabase/admin";
import type { OrderInput, ServiceCallReason } from "@/lib/validation/guest";
import { heldCourses, zonesOf } from "@/lib/waiter/board";
import type {
  ApproveResult,
  CloseResult,
  FireCourseResult,
  OpenTableResult,
  OrderingMode,
  QrResult,
  RejectReason,
  ServedResult,
  SimpleResult,
  TransferResult,
  WaiterActionCode,
  WaiterBoard,
  WaiterCallNote,
  WaiterItemStatus,
  WaiterOrderResult,
  WaiterPendingNote,
  WaiterReadyNote,
  WaiterSessionSummary,
  WaiterSnapshot,
  WaiterTable,
  WaiterWorkspace,
  WorkspaceItem,
} from "@/lib/waiter/types";

/**
 * Waiter POS & live service operations (CLAUDE.md §3.5, §5, Phase 4A).
 * `restaurantId` and `staffId` always come from the verified staff session;
 * every write goes through one transactional RPC, followed by pings after the
 * commit (staff + session topics, KDS topics when the kitchen/bar must react).
 */

export const WAITER_ITEM_LIMIT = 3000;
const POPULAR_LIMIT = 8;
const POPULAR_DAYS = 14;
const POPULAR_SAMPLE = 2000;

function tableLabel(table: { number: number; label: string | null }): string {
  return table.label ?? hu.kds.tableFallback(table.number);
}

interface TableRow {
  id: string;
  number: number;
  label: string | null;
  zone: string | null;
  capacity: number;
}

interface SessionRow {
  id: string;
  table_id: string;
  status: "open" | "paying";
  qr_ordering_enabled: boolean;
  opened_at: string;
  session_pin: string | null;
}

interface OrderRow {
  id: string;
  table_session_id: string;
  ticket_no: number;
  status: "pending_approval" | "active" | "rejected" | "completed";
  created_at: string;
}

interface ItemRow {
  id: string;
  order_id: string;
  table_session_id: string;
  name_hu_snapshot: string;
  station: KdsStation;
  course: Course;
  course_status: "held" | "fired";
  item_status: WaiterItemStatus;
  quantity: number;
  cancelled_quantity: number;
  unit_price_huf: number;
  modifiers_snapshot: { label_hu?: string }[] | null;
  note: string | null;
  ready_at: string | null;
  version: number;
  created_at: string;
}

const ITEM_COLUMNS =
  "id, order_id, table_session_id, name_hu_snapshot, station, course, course_status, item_status, quantity, cancelled_quantity, unit_price_huf, modifiers_snapshot, note, ready_at, version, created_at";

function activeQty(item: Pick<ItemRow, "quantity" | "cancelled_quantity">): number {
  return item.quantity - item.cancelled_quantity;
}

function lineTotal(item: ItemRow): number {
  return item.item_status === "cancelled" ? 0 : activeQty(item) * item.unit_price_huf;
}

function byCreatedDesc<T extends { createdAt: string }>(a: T, b: T): number {
  return b.createdAt.localeCompare(a.createdAt);
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

async function loadLive(restaurantId: string, sessionIds: string[]) {
  const db = getAdminClient();
  if (sessionIds.length === 0) return { orders: [] as OrderRow[], items: [] as ItemRow[], calls: [] as CallRow[] };
  const [orders, items, calls] = await Promise.all([
    db
      .from("orders")
      .select("id, table_session_id, ticket_no, status, created_at")
      .eq("restaurant_id", restaurantId)
      .in("table_session_id", sessionIds)
      .in("status", ["pending_approval", "active", "completed"])
      .order("created_at")
      .order("ticket_no"),
    db
      .from("order_items")
      .select(ITEM_COLUMNS)
      .eq("restaurant_id", restaurantId)
      .in("table_session_id", sessionIds)
      .order("created_at")
      .order("id")
      .limit(WAITER_ITEM_LIMIT),
    db
      .from("service_calls")
      .select("id, table_session_id, reason, created_at")
      .eq("restaurant_id", restaurantId)
      .in("table_session_id", sessionIds)
      .eq("status", "open")
      .order("created_at", { ascending: false }),
  ]);
  if (orders.error) throw new Error(`waiter orders failed: ${orders.error.message}`);
  if (items.error) throw new Error(`waiter items failed: ${items.error.message}`);
  if (calls.error) throw new Error(`waiter calls failed: ${calls.error.message}`);
  return {
    orders: (orders.data ?? []) as OrderRow[],
    items: (items.data ?? []) as unknown as ItemRow[],
    calls: (calls.data ?? []) as CallRow[],
  };
}

interface CallRow {
  id: string;
  table_session_id: string;
  reason: ServiceCallReason;
  created_at: string;
}

export async function getWaiterBoard(restaurantId: string): Promise<WaiterBoard> {
  const db = getAdminClient();
  const [restaurant, tables, sessions] = await Promise.all([
    db.from("restaurants").select("ordering_mode").eq("id", restaurantId).single(),
    db
      .from("tables")
      .select("id, number, label, zone, capacity")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .order("number"),
    db
      .from("table_sessions")
      .select("id, table_id, status, qr_ordering_enabled, opened_at")
      .eq("restaurant_id", restaurantId)
      .in("status", ["open", "paying"]),
  ]);
  if (restaurant.error) throw new Error(`getWaiterBoard restaurant failed: ${restaurant.error.message}`);
  if (tables.error) throw new Error(`getWaiterBoard tables failed: ${tables.error.message}`);
  if (sessions.error) throw new Error(`getWaiterBoard sessions failed: ${sessions.error.message}`);

  const tableRows = (tables.data ?? []) as TableRow[];
  const sessionRows = (sessions.data ?? []) as Omit<SessionRow, "session_pin">[];
  const live = await loadLive(
    restaurantId,
    sessionRows.map((session) => session.id),
  );

  const labelByTable = new Map(tableRows.map((table) => [table.id, tableLabel(table)]));
  const sessionById = new Map(sessionRows.map((session) => [session.id, session]));
  const labelBySession = (sessionId: string) => {
    const session = sessionById.get(sessionId);
    return (session && labelByTable.get(session.table_id)) ?? "";
  };

  const summaries = new Map<string, WaiterSessionSummary>(
    sessionRows.map((session) => [
      session.id,
      {
        id: session.id,
        status: session.status,
        qrOrderingEnabled: session.qr_ordering_enabled,
        openedAt: session.opened_at,
        totalHuf: 0,
        pendingOrders: 0,
        readyItems: 0,
        openCalls: 0,
      },
    ]),
  );

  const orderById = new Map(live.orders.map((order) => [order.id, order]));
  const pendingLines = new Map<string, WaiterPendingNote>();
  for (const order of live.orders) {
    if (order.status !== "pending_approval") continue;
    const summary = summaries.get(order.table_session_id);
    if (summary) summary.pendingOrders += 1;
    pendingLines.set(order.id, {
      orderId: order.id,
      ticketNo: order.ticket_no,
      tableSessionId: order.table_session_id,
      tableLabel: labelBySession(order.table_session_id),
      createdAt: order.created_at,
      lines: [],
      totalHuf: 0,
    });
  }

  const ready: WaiterReadyNote[] = [];
  for (const item of live.items) {
    const order = orderById.get(item.order_id);
    if (!order) continue; // rejected order
    const summary = summaries.get(item.table_session_id);
    if (summary) summary.totalHuf += lineTotal(item);
    const pending = pendingLines.get(item.order_id);
    if (pending && item.item_status !== "cancelled") {
      pending.lines.push({ nameHu: item.name_hu_snapshot, quantity: activeQty(item) });
      pending.totalHuf += lineTotal(item);
    }
    if (order.status === "active" && item.item_status === "ready" && activeQty(item) > 0) {
      if (summary) summary.readyItems += 1;
      ready.push({
        itemId: item.id,
        tableSessionId: item.table_session_id,
        tableLabel: labelBySession(item.table_session_id),
        nameHu: item.name_hu_snapshot,
        quantity: activeQty(item),
        station: item.station,
        readyAt: item.ready_at ?? item.created_at,
        version: item.version,
      });
    }
  }

  const calls: WaiterCallNote[] = [];
  for (const call of live.calls) {
    const summary = summaries.get(call.table_session_id);
    if (summary) summary.openCalls += 1;
    calls.push({
      id: call.id,
      tableSessionId: call.table_session_id,
      tableLabel: labelBySession(call.table_session_id),
      reason: call.reason,
      createdAt: call.created_at,
    });
  }

  const sessionByTable = new Map(sessionRows.map((session) => [session.table_id, session.id]));
  const result: WaiterTable[] = tableRows.map((table) => {
    const sessionId = sessionByTable.get(table.id);
    return {
      id: table.id,
      number: table.number,
      label: tableLabel(table),
      zone: table.zone,
      capacity: table.capacity,
      session: sessionId ? (summaries.get(sessionId) ?? null) : null,
    };
  });

  return {
    serverNow: Date.now(),
    orderingMode: (restaurant.data as { ordering_mode: OrderingMode }).ordering_mode,
    zones: zonesOf(tableRows),
    tables: result,
    calls: calls.sort(byCreatedDesc),
    pending: [...pendingLines.values()].sort(byCreatedDesc),
    ready: ready.sort((a, b) => b.readyAt.localeCompare(a.readyAt)),
  };
}

/** Table workspace of one live session, or null when it is closed / unknown. */
export async function getWaiterWorkspace(
  restaurantId: string,
  tableSessionId: string,
  orderingMode: OrderingMode,
): Promise<WaiterWorkspace | null> {
  const db = getAdminClient();
  const { data, error } = await db
    .from("table_sessions")
    .select("id, table_id, status, qr_ordering_enabled, opened_at, session_pin, tables!inner(number, label)")
    .eq("restaurant_id", restaurantId)
    .eq("id", tableSessionId)
    .in("status", ["open", "paying"])
    .maybeSingle();
  if (error) throw new Error(`getWaiterWorkspace session failed: ${error.message}`);
  if (!data) return null;
  const session = data as unknown as SessionRow & { tables: { number: number; label: string | null } };

  const [live, balances, payments] = await Promise.all([
    loadLive(restaurantId, [session.id]),
    loadSessionBalances(restaurantId, session.id),
    listSessionPayments(restaurantId, session.id),
  ]);
  const orderById = new Map(live.orders.map((order) => [order.id, order]));
  const items: WorkspaceItem[] = [];
  let totalHuf = 0;
  let openHuf = 0;
  let paidHuf = 0;
  let hasPendingStarter = false;
  for (const item of live.items) {
    const order = orderById.get(item.order_id);
    if (!order || order.status === "rejected") continue;
    totalHuf += lineTotal(item);
    if (item.course === "starter" && order.status !== "completed" && !["served", "cancelled"].includes(item.item_status)) {
      hasPendingStarter = true;
    }
    const balance = balances.get(item.id);
    if (balance) {
      openHuf += balance.openHuf;
      paidHuf += balance.paidHuf;
    }
    items.push({
      id: item.id,
      orderId: item.order_id,
      ticketNo: order.ticket_no,
      orderStatus: order.status,
      nameHu: item.name_hu_snapshot,
      quantity: item.item_status === "cancelled" ? item.quantity : activeQty(item),
      cancelledQuantity: item.cancelled_quantity,
      lineTotalHuf: lineTotal(item),
      openHuf: balance?.openHuf ?? 0,
      unitPriceHuf: item.unit_price_huf,
      modifiers: (item.modifiers_snapshot ?? []).map((modifier) => modifier.label_hu ?? "").filter(Boolean),
      note: item.note,
      course: item.course,
      courseStatus: item.course_status,
      itemStatus: item.item_status,
      version: item.version,
    });
  }

  return {
    sessionId: session.id,
    tableId: session.table_id,
    tableLabel: tableLabel(session.tables),
    status: session.status,
    qrOrderingEnabled: session.qr_ordering_enabled,
    sessionPin: orderingMode === "pin_required" ? session.session_pin : null,
    openedAt: session.opened_at,
    totalHuf,
    items,
    heldCourses: heldCourses(items),
    pendingOrders: live.orders
      .filter((order) => order.status === "pending_approval")
      .map((order) => ({ orderId: order.id, ticketNo: order.ticket_no })),
    hasPendingStarter,
    openHuf,
    paidHuf,
    payments,
  };
}

export async function getWaiterSnapshot(restaurantId: string, tableSessionId: string | null): Promise<WaiterSnapshot> {
  const [board, availability] = await Promise.all([getWaiterBoard(restaurantId), getMenuAvailability(restaurantId)]);
  const workspace = tableSessionId ? await getWaiterWorkspace(restaurantId, tableSessionId, board.orderingMode) : null;
  return { board, workspace, availability };
}

/** Most ordered menu items of the last 14 days ("Gyakori" in the POS picker). */
export async function getPopularItemIds(restaurantId: string): Promise<string[]> {
  const since = new Date(Date.now() - POPULAR_DAYS * 24 * 60 * 60 * 1000).toISOString();
  const { data, error } = await getAdminClient()
    .from("order_items")
    .select("menu_item_id, quantity")
    .eq("restaurant_id", restaurantId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(POPULAR_SAMPLE);
  if (error) throw new Error(`getPopularItemIds failed: ${error.message}`);
  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { menu_item_id: string; quantity: number }[]) {
    counts.set(row.menu_item_id, (counts.get(row.menu_item_id) ?? 0) + row.quantity);
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, POPULAR_LIMIT)
    .map(([id]) => id);
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

const GF_TO_WAITER_CODE: Record<string, WaiterActionCode> = {
  GF_INVALID_INPUT: "invalid_input",
  GF_STAFF_INVALID: "forbidden",
  GF_FORBIDDEN: "forbidden",
  GF_NOT_FOUND: "not_found",
  GF_SESSION_NOT_FOUND: "not_found",
  GF_SESSION_NOT_OPEN: "session_not_open",
  GF_ORDER_NOT_PENDING: "order_not_pending",
  GF_ORDER_NOT_ACTIVE: "invalid_transition",
  GF_NOT_HELD: "not_held",
  GF_NOT_FIRED: "invalid_transition",
  GF_TABLE_OCCUPIED: "table_occupied",
  GF_PENDING_ORDERS: "pending_orders",
  GF_OPEN_BALANCE: "open_balance",
  GF_STALE: "stale",
  GF_INVALID_TRANSITION: "invalid_transition",
  GF_UNDO_EXPIRED: "undo_expired",
  GF_ITEM_NOT_FOUND: "item_unavailable",
  GF_ITEM_UNAVAILABLE: "item_unavailable",
  GF_OPTION_UNAVAILABLE: "option_unavailable",
  GF_OPTION_INVALID: "invalid_selection",
  GF_MODIFIER_SELECTION: "invalid_selection",
  GF_INVALID_PRICE: "invalid_selection",
  GF_IDEMPOTENCY_CONFLICT: "invalid_input",
};

function failure(code: string | null): { ok: false; code: WaiterActionCode } {
  return { ok: false, code: (code && GF_TO_WAITER_CODE[code]) || "unexpected" };
}

type RpcOutcome<T> = { ok: true; row: T } | { ok: false; code: WaiterActionCode };

async function rpc<T>(fn: string, args: Record<string, unknown>): Promise<RpcOutcome<T>> {
  const { data, error } = await getAdminClient().rpc(fn, args);
  if (error) {
    const code = gfCodeOf(error.message);
    if (code) return failure(code);
    throw new Error(`${fn} failed: ${error.message}`);
  }
  return { ok: true, row: data as T };
}

function baseTopics(restaurantId: string, tableSessionId: string): string[] {
  return [staffTopic(restaurantId), sessionTopic(restaurantId, tableSessionId)];
}

function withKds(restaurantId: string, tableSessionId: string, stations: readonly KdsStation[]): string[] {
  return [...baseTopics(restaurantId, tableSessionId), ...stations.map((station) => kdsTopic(restaurantId, station))];
}

interface Actor {
  restaurantId: string;
  staffId: string;
}

export async function openTable(input: Actor & { tableId: string; qrOrderingEnabled: boolean }): Promise<OpenTableResult> {
  const result = await rpc<{ table_session_id: string; created: boolean }>("open_table_session_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_table_id: input.tableId,
    p_qr_ordering_enabled: input.qrOrderingEnabled,
    p_session_pin: generateSessionPin(),
  });
  if (!result.ok) return result;
  if (result.row.created) await emitSync(baseTopics(input.restaurantId, result.row.table_session_id));
  return { ok: true, tableSessionId: result.row.table_session_id, created: result.row.created };
}

export async function setQrOrdering(input: Actor & { tableSessionId: string; enabled: boolean }): Promise<QrResult> {
  const result = await rpc<{ qr_ordering_enabled: boolean; changed: boolean }>("set_qr_ordering_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_table_session_id: input.tableSessionId,
    p_enabled: input.enabled,
  });
  if (!result.ok) return result;
  if (result.row.changed) await emitSync(baseTopics(input.restaurantId, input.tableSessionId));
  return { ok: true, enabled: result.row.qr_ordering_enabled };
}

export async function approveOrder(input: Actor & { orderId: string }): Promise<ApproveResult> {
  const result = await rpc<{ table_session_id: string; ticket_no: number; stations: KdsStation[] }>("approve_order_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_order_id: input.orderId,
  });
  if (!result.ok) return result;
  await emitSync(withKds(input.restaurantId, result.row.table_session_id, result.row.stations));
  return { ok: true, ticketNo: result.row.ticket_no };
}

export async function rejectOrder(input: Actor & { orderId: string; reason: RejectReason }): Promise<ApproveResult> {
  const result = await rpc<{ table_session_id: string; ticket_no: number }>("reject_order_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_order_id: input.orderId,
    p_reason: input.reason,
  });
  if (!result.ok) return result;
  await emitSync(baseTopics(input.restaurantId, result.row.table_session_id));
  return { ok: true, ticketNo: result.row.ticket_no };
}

export async function fireCourse(
  input: Actor & { tableSessionId: string; course: "main" | "dessert" },
): Promise<FireCourseResult> {
  const result = await rpc<{ fired_count: number; stations: KdsStation[] }>("fire_course_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_table_session_id: input.tableSessionId,
    p_course: input.course,
  });
  if (!result.ok) return result;
  await emitSync(withKds(input.restaurantId, input.tableSessionId, result.row.stations));
  return { ok: true, firedCount: result.row.fired_count };
}

export async function transferTable(input: Actor & { tableSessionId: string; toTableId: string }): Promise<TransferResult> {
  const result = await rpc<{ qr_ordering_enabled: boolean }>("transfer_table_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_table_session_id: input.tableSessionId,
    p_to_table_id: input.toTableId,
  });
  if (!result.ok) return result;
  // KDS cards show the table label.
  await emitSync(withKds(input.restaurantId, input.tableSessionId, ["kitchen", "bar"]));
  return { ok: true, qrOrderingEnabled: result.row.qr_ordering_enabled };
}

export async function resolveServiceCall(input: Actor & { serviceCallId: string }): Promise<SimpleResult> {
  const result = await rpc<{ table_session_id: string; changed: boolean }>("resolve_service_call_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_service_call_id: input.serviceCallId,
  });
  if (!result.ok) return result;
  if (result.row.changed) await emitSync(baseTopics(input.restaurantId, result.row.table_session_id));
  return { ok: true };
}

export async function closeTable(input: Actor & { tableSessionId: string }): Promise<CloseResult> {
  const result = await rpc<{ qr_ordering_enabled: boolean }>("close_table_session_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_table_session_id: input.tableSessionId,
  });
  if (!result.ok) return result;
  await emitSync(withKds(input.restaurantId, input.tableSessionId, ["kitchen", "bar"]));
  return { ok: true, qrOrderingEnabled: result.row.qr_ordering_enabled };
}

/** "Felszolgálva" (ready → served) and its undo (served → ready, ≤ 10 s, same waiter). */
export async function setServed(
  input: Actor & { itemId: string; served: boolean; expectedVersion: number },
): Promise<ServedResult> {
  const result = await transitionItem({
    restaurantId: input.restaurantId,
    staffId: input.staffId,
    itemId: input.itemId,
    toStatus: input.served ? "served" : "ready",
    expectedVersion: input.expectedVersion,
  });
  if (!result.ok) {
    const map: Partial<Record<string, WaiterActionCode>> = {
      stale: "stale",
      undo_expired: "undo_expired",
      forbidden: "forbidden",
      not_found: "not_found",
      order_not_active: "invalid_transition",
      invalid_transition: "invalid_transition",
      invalid_input: "invalid_input",
    };
    return { ok: false, code: map[result.code] ?? "unexpected" };
  }
  return { ok: true, version: result.version, itemStatus: result.itemStatus };
}

/** Manual POS entry: a waiter order is always `active` (CLAUDE.md §5.1). */
export async function submitWaiterOrder(input: Actor & { tableSessionId: string; order: OrderInput }): Promise<WaiterOrderResult> {
  let result: CreateOrderTxResult;
  try {
    result = await callCreateOrderTx({
      restaurantId: input.restaurantId,
      tableSessionId: input.tableSessionId,
      source: "waiter",
      staffId: input.staffId,
      guestSessionId: null,
      idempotencyKey: input.order.idempotencyKey,
      lines: input.order.lines,
      mainAfterStarter: input.order.mainAfterStarter,
      dessertNow: input.order.dessertNow,
    });
  } catch (error) {
    if (error instanceof GfError) return failure(error.code);
    throw error;
  }
  if (result.created) await emitSync(orderSyncTopics(input.restaurantId, input.tableSessionId, result));
  return { ok: true, ticketNo: result.ticketNo, created: result.created };
}
