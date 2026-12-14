import "server-only";

import { isAllergenCode } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";
import type {
  KdsActionCode,
  KdsActionResult,
  KdsCourse,
  KdsItem,
  KdsItemStatus,
  KdsSnapshot,
  KdsStation,
  KdsStationMenuItem,
  VoidReason,
} from "@/lib/kds/types";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, sessionTopic, staffTopic } from "@/lib/realtime/topics";
import { gfCodeOf } from "@/lib/services/errors";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Kitchen / Bar KDS (CLAUDE.md §5.3–§5.5). `restaurantId` and `staffId` always
 * come from the verified staff session. The board shows only items of
 * `active` orders in open/paying sessions: items of `pending_approval` orders
 * never appear (DECISIONS.md, Phase 2).
 */

export const KDS_BOARD_LIMIT = 500;

interface BoardRow {
  id: string;
  order_id: string;
  name_hu_snapshot: string;
  course: KdsCourse;
  course_status: "held" | "fired";
  item_status: KdsItemStatus;
  quantity: number;
  cancelled_quantity: number;
  modifiers_snapshot: { group_hu?: string; label_hu?: string }[] | null;
  allergens_snapshot: string[] | null;
  note: string | null;
  fired_at: string | null;
  started_at: string | null;
  ready_at: string | null;
  version: number;
  orders: { ticket_no: number; source: "guest" | "waiter"; status: string; created_at: string };
  table_sessions: { status: string; tables: { number: number; label: string | null } };
}

export async function getKdsBoard(restaurantId: string, station: KdsStation): Promise<KdsSnapshot> {
  const db = getAdminClient();
  const [restaurant, items] = await Promise.all([
    db.from("restaurants").select("kds_warn_minutes, kds_late_minutes").eq("id", restaurantId).single(),
    db
      .from("order_items")
      .select(
        "id, order_id, name_hu_snapshot, course, course_status, item_status, quantity, cancelled_quantity, modifiers_snapshot, allergens_snapshot, note, fired_at, started_at, ready_at, version, orders!inner(ticket_no, source, status, created_at), table_sessions!inner(status, tables!inner(number, label))",
      )
      .eq("restaurant_id", restaurantId)
      .eq("station", station)
      .in("item_status", ["queued", "preparing", "ready"])
      .eq("orders.status", "active")
      .in("table_sessions.status", ["open", "paying"])
      .order("fired_at", { ascending: true, nullsFirst: false })
      .order("created_at")
      .order("id")
      .limit(KDS_BOARD_LIMIT),
  ]);
  if (restaurant.error) throw new Error(`getKdsBoard restaurant failed: ${restaurant.error.message}`);
  if (items.error) throw new Error(`getKdsBoard items failed: ${items.error.message}`);

  const rows = (items.data ?? []) as unknown as BoardRow[];
  const result: KdsItem[] = [];
  for (const row of rows) {
    // Defence in depth: the inner joins already filter these.
    if (row.orders.status !== "active") continue;
    const activeQty = row.quantity - row.cancelled_quantity;
    if (activeQty <= 0) continue;
    const table = row.table_sessions.tables;
    result.push({
      id: row.id,
      orderId: row.order_id,
      ticketNo: row.orders.ticket_no,
      source: row.orders.source,
      orderCreatedAt: row.orders.created_at,
      tableLabel: table.label ?? hu.kds.tableFallback(table.number),
      nameHu: row.name_hu_snapshot,
      activeQty,
      modifiers: (row.modifiers_snapshot ?? []).map((modifier) => ({
        groupHu: modifier.group_hu ?? "",
        labelHu: modifier.label_hu ?? "",
      })),
      note: row.note,
      allergens: (row.allergens_snapshot ?? []).filter(isAllergenCode),
      course: row.course,
      courseStatus: row.course_status,
      itemStatus: row.item_status,
      firedAt: row.fired_at,
      startedAt: row.started_at,
      readyAt: row.ready_at,
      version: row.version,
    });
  }

  const thresholds = restaurant.data as { kds_warn_minutes: number; kds_late_minutes: number };
  return {
    serverNow: Date.now(),
    warnMinutes: thresholds.kds_warn_minutes,
    lateMinutes: thresholds.kds_late_minutes,
    items: result,
  };
}

// ---------------------------------------------------------------------------
// Item actions
// ---------------------------------------------------------------------------

const GF_TO_KDS_CODE: Record<string, KdsActionCode> = {
  GF_STALE: "stale",
  GF_UNDO_EXPIRED: "undo_expired",
  GF_FORBIDDEN: "forbidden",
  GF_STAFF_INVALID: "forbidden",
  GF_INVALID_TRANSITION: "invalid_transition",
  GF_NOT_FIRED: "invalid_transition",
  GF_NOT_HELD: "invalid_transition",
  GF_NOT_FOUND: "not_found",
  GF_ORDER_NOT_ACTIVE: "order_not_active",
  GF_SESSION_NOT_OPEN: "order_not_active",
  GF_VOID_PAID: "void_paid",
  GF_INVALID_INPUT: "invalid_input",
};

interface ItemTxRow {
  item_id: string;
  order_id: string;
  table_session_id: string;
  station: KdsStation;
  item_status: string;
  course_status: "held" | "fired";
  version: number;
}

/** Topics to ping after a committed item change. */
export function itemSyncTopics(restaurantId: string, row: Pick<ItemTxRow, "station" | "table_session_id">): string[] {
  return [kdsTopic(restaurantId, row.station), staffTopic(restaurantId), sessionTopic(restaurantId, row.table_session_id)];
}

async function runItemTx(
  restaurantId: string,
  fn: "transition_item_status_tx" | "void_order_item_tx" | "fire_course_tx",
  args: Record<string, unknown>,
): Promise<KdsActionResult> {
  const { data, error } = await getAdminClient().rpc(fn, args);
  if (error) {
    const code = gfCodeOf(error.message);
    if (code) return { ok: false, code: GF_TO_KDS_CODE[code] ?? "unexpected" };
    throw new Error(`${fn} failed: ${error.message}`);
  }
  const row = data as ItemTxRow;
  await emitSync(itemSyncTopics(restaurantId, row));
  return {
    ok: true,
    itemId: row.item_id,
    version: row.version,
    itemStatus: row.item_status,
    courseStatus: row.course_status,
  };
}

export function transitionItem(input: {
  restaurantId: string;
  staffId: string;
  itemId: string;
  toStatus: "queued" | "preparing" | "ready" | "served";
  expectedVersion: number;
}): Promise<KdsActionResult> {
  return runItemTx(input.restaurantId, "transition_item_status_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_item_id: input.itemId,
    p_to_status: input.toStatus,
    p_expected_version: input.expectedVersion,
  });
}

export function voidItem(input: {
  restaurantId: string;
  staffId: string;
  itemId: string;
  quantity: number;
  reason: VoidReason;
  expectedVersion: number | null;
}): Promise<KdsActionResult> {
  return runItemTx(input.restaurantId, "void_order_item_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_item_id: input.itemId,
    p_quantity: input.quantity,
    p_reason: input.reason,
    p_expected_version: input.expectedVersion,
  });
}

export function fireItem(input: { restaurantId: string; staffId: string; itemId: string }): Promise<KdsActionResult> {
  return runItemTx(input.restaurantId, "fire_course_tx", {
    p_restaurant_id: input.restaurantId,
    p_staff_id: input.staffId,
    p_item_id: input.itemId,
  });
}

// ---------------------------------------------------------------------------
// "Kifogyott tételek" (CLAUDE.md §5.7)
// ---------------------------------------------------------------------------

interface StationMenuRow {
  id: string;
  name_hu: string;
  is_available: boolean;
  categories: { name_hu: string; station: string; is_active: boolean; sort_order: number };
}

export async function getStationMenu(restaurantId: string, station: KdsStation): Promise<KdsStationMenuItem[]> {
  const { data, error } = await getAdminClient()
    .from("menu_items")
    .select("id, name_hu, is_available, sort_order, categories!inner(name_hu, station, is_active, sort_order)")
    .eq("restaurant_id", restaurantId)
    .eq("is_active", true)
    .eq("categories.station", station)
    .eq("categories.is_active", true)
    .order("sort_order")
    .order("id")
    .limit(KDS_BOARD_LIMIT);
  if (error) throw new Error(`getStationMenu failed: ${error.message}`);
  const rows = (data ?? []) as unknown as StationMenuRow[];
  return rows
    .map((row, index) => ({ row, index }))
    .sort((a, b) => a.row.categories.sort_order - b.row.categories.sort_order || a.index - b.index)
    .map(({ row }) => ({
      id: row.id,
      nameHu: row.name_hu,
      categoryHu: row.categories.name_hu,
      isAvailable: row.is_available,
    }));
}

export type AvailabilityResult = { ok: true } | { ok: false; code: "not_found" | "forbidden" };

/** Toggles `is_available` of one menu item of this station; pings menu + KDS topics. */
export async function setItemAvailability(input: {
  restaurantId: string;
  station: KdsStation;
  menuItemId: string;
  available: boolean;
}): Promise<AvailabilityResult> {
  const db = getAdminClient();
  const { data, error } = await db
    .from("menu_items")
    .select("id, categories!inner(station)")
    .eq("restaurant_id", input.restaurantId)
    .eq("id", input.menuItemId)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(`setItemAvailability lookup failed: ${error.message}`);
  const row = data as unknown as { id: string; categories: { station: string } } | null;
  if (!row) return { ok: false, code: "not_found" };
  if (row.categories.station !== input.station) return { ok: false, code: "forbidden" };

  const update = await db
    .from("menu_items")
    .update({ is_available: input.available })
    .eq("restaurant_id", input.restaurantId)
    .eq("id", input.menuItemId);
  if (update.error) throw new Error(`setItemAvailability update failed: ${update.error.message}`);

  await emitSync([menuTopic(input.restaurantId), kdsTopic(input.restaurantId, input.station)]);
  return { ok: true };
}
