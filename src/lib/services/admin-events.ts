import "server-only";

import type { EventType } from "@/lib/admin/event-types";
import { getAdminClient } from "@/lib/supabase/admin";
import { businessDayRange } from "@/lib/time/business-day";
import { serializeEventCursor, type EventLogQuery } from "@/lib/validation/admin";

/**
 * Eseménynapló (Phase 5): read-only, newest first, keyset pagination on
 * (created_at, id) backed by order_events_log_idx. The restaurant comes from
 * the admin session; every lookup below is scoped to it.
 */

export const EVENT_LOG_PAGE_SIZE = 50;

export interface EventTableRef {
  number: number;
  label: string | null;
}

export interface EventLogEntry {
  id: string;
  createdAt: string;
  eventType: EventType | string;
  actorType: "staff" | "guest" | "system";
  actorName: string | null;
  reason: string | null;
  table: EventTableRef | null;
  ticketNo: number | null;
  itemName: string | null;
  quantity: number | null;
  statusFrom: string | null;
  statusTo: string | null;
  method: string | null;
  amountHuf: number | null;
  qrEnabled: boolean | null;
  fromTable: EventTableRef | null;
  toTable: EventTableRef | null;
}

export interface EventLogPage {
  /** Restaurant timezone, for displaying event times. */
  timezone: string;
  entries: EventLogEntry[];
  nextCursor: string | null;
  staffOptions: { id: string; name: string; isActive: boolean }[];
}

interface EventRow {
  id: string;
  created_at: string;
  event_type: string;
  actor_type: "staff" | "guest" | "system";
  actor_staff_id: string | null;
  reason: string | null;
  payload: Record<string, unknown>;
  order_id: string | null;
  order_item_id: string | null;
  table_session_id: string;
}

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const int = (value: unknown): number | null => (typeof value === "number" && Number.isInteger(value) ? value : null);
const bool = (value: unknown): boolean | null => (typeof value === "boolean" ? value : null);
const unique = (values: (string | null)[]): string[] => [...new Set(values.filter((value): value is string => !!value))];

export async function getEventLog(restaurantId: string, query: EventLogQuery): Promise<EventLogPage> {
  const db = getAdminClient();

  const { data: staffRows, error: staffError } = await db
    .from("staff_users")
    .select("id, name, is_active")
    .eq("restaurant_id", restaurantId)
    .order("name");
  if (staffError) throw new Error(`getEventLog staff failed: ${staffError.message}`);
  const staff = (staffRows ?? []) as { id: string; name: string; is_active: boolean }[];

  let request = db
    .from("order_events")
    .select("id, created_at, event_type, actor_type, actor_staff_id, reason, payload, order_id, order_item_id, table_session_id")
    .eq("restaurant_id", restaurantId);

  const { data: restaurant, error: restaurantError } = await db
    .from("restaurants")
    .select("timezone, business_day_cutoff_hour")
    .eq("id", restaurantId)
    .single();
  if (restaurantError) throw new Error(`getEventLog restaurant failed: ${restaurantError.message}`);
  const settings = restaurant as { timezone: string; business_day_cutoff_hour: number };

  if (query.date) {
    const range = businessDayRange(query.date, settings.timezone, settings.business_day_cutoff_hour);
    request = request.gte("created_at", range.from.toISOString()).lt("created_at", range.to.toISOString());
  }
  if (query.type) request = request.eq("event_type", query.type);
  if (query.staffId) request = request.eq("actor_staff_id", query.staffId);
  if (query.cursor) {
    // Values are validated (timestamp / uuid) and quoted for the logic tree.
    const { createdAt, id } = query.cursor;
    request = request.or(`created_at.lt."${createdAt}",and(created_at.eq."${createdAt}",id.lt.${id})`);
  }

  const { data, error } = await request
    .order("created_at", { ascending: false })
    .order("id", { ascending: false })
    .limit(EVENT_LOG_PAGE_SIZE + 1);
  if (error) throw new Error(`getEventLog failed: ${error.message}`);
  const rows = (data ?? []) as EventRow[];
  const page = rows.slice(0, EVENT_LOG_PAGE_SIZE);
  const last = page[page.length - 1];
  const nextCursor = rows.length > EVENT_LOG_PAGE_SIZE && last ? serializeEventCursor(last.created_at, last.id) : null;

  // Batch lookups, all tenant-scoped.
  const sessionIds = unique(page.map((row) => row.table_session_id));
  const orderIds = unique(page.map((row) => row.order_id));
  const itemIds = unique(page.map((row) => row.order_item_id));

  const [sessions, orders, items] = await Promise.all([
    sessionIds.length
      ? db.from("table_sessions").select("id, table_id").eq("restaurant_id", restaurantId).in("id", sessionIds)
      : Promise.resolve({ data: [], error: null }),
    orderIds.length
      ? db.from("orders").select("id, ticket_no").eq("restaurant_id", restaurantId).in("id", orderIds)
      : Promise.resolve({ data: [], error: null }),
    itemIds.length
      ? db.from("order_items").select("id, name_hu_snapshot").eq("restaurant_id", restaurantId).in("id", itemIds)
      : Promise.resolve({ data: [], error: null }),
  ]);
  for (const result of [sessions, orders, items]) {
    if (result.error) throw new Error(`getEventLog lookup failed: ${result.error.message}`);
  }
  const sessionTable = new Map(((sessions.data ?? []) as { id: string; table_id: string }[]).map((row) => [row.id, row.table_id]));
  const ticketOf = new Map(((orders.data ?? []) as { id: string; ticket_no: number }[]).map((row) => [row.id, row.ticket_no]));
  const itemName = new Map(((items.data ?? []) as { id: string; name_hu_snapshot: string }[]).map((row) => [row.id, row.name_hu_snapshot]));

  const tableIds = unique([
    ...sessionTable.values(),
    ...page.flatMap((row) => [str(row.payload.from_table_id), str(row.payload.to_table_id)]),
  ]);
  const tableMap = new Map<string, EventTableRef>();
  if (tableIds.length) {
    const { data: tableRows, error: tableError } = await db
      .from("tables")
      .select("id, number, label")
      .eq("restaurant_id", restaurantId)
      .in("id", tableIds);
    if (tableError) throw new Error(`getEventLog tables failed: ${tableError.message}`);
    for (const row of (tableRows ?? []) as { id: string; number: number; label: string | null }[]) {
      tableMap.set(row.id, { number: row.number, label: row.label });
    }
  }
  const staffName = new Map(staff.map((row) => [row.id, row.name]));
  const tableRef = (id: string | null | undefined) => (id ? (tableMap.get(id) ?? null) : null);

  const entries: EventLogEntry[] = page.map((row) => {
    const payload = row.payload ?? {};
    const isVoid = row.event_type === "item_voided";
    const isStatus = row.event_type === "item_status_changed" || row.event_type === "item_status_undone";
    return {
      id: row.id,
      createdAt: row.created_at,
      eventType: row.event_type,
      actorType: row.actor_type,
      actorName: row.actor_staff_id ? (staffName.get(row.actor_staff_id) ?? null) : null,
      reason: row.reason,
      table: tableRef(sessionTable.get(row.table_session_id)),
      ticketNo: (row.order_id ? ticketOf.get(row.order_id) : undefined) ?? int(payload.ticket_no),
      itemName: row.order_item_id ? (itemName.get(row.order_item_id) ?? null) : null,
      quantity: isVoid ? int(payload.quantity) : null,
      statusFrom: isStatus ? str(payload.from) : null,
      statusTo: isStatus ? str(payload.to) : null,
      method: str(payload.method),
      amountHuf: int(payload.total_huf),
      qrEnabled: row.event_type === "qr_ordering_changed" ? bool(payload.enabled) : row.event_type === "session_opened" ? bool(payload.qr_ordering_enabled) : null,
      fromTable: tableRef(str(payload.from_table_id)),
      toTable: tableRef(str(payload.to_table_id)),
    };
  });

  return {
    timezone: settings.timezone,
    entries,
    nextCursor,
    staffOptions: staff.map((row) => ({ id: row.id, name: row.name, isActive: row.is_active })),
  };
}
