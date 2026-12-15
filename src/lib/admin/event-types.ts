/**
 * Every order_events.event_type the migrations write. The event log filter and
 * its Hungarian labels (hu.admin.events.types) are built from this list; a test
 * scans supabase/migrations so a new event type cannot ship without a label.
 */
export const EVENT_TYPES = [
  "order_created",
  "order_approved",
  "order_rejected",
  "item_fired",
  "item_status_changed",
  "item_status_undone",
  "item_voided",
  "session_opened",
  "qr_ordering_changed",
  "table_transferred",
  "service_call_resolved",
  "session_closed",
  "payment_created",
  "payment_refunded",
  "demo_reset",
] as const;

export type EventType = (typeof EVENT_TYPES)[number];

export function isEventType(value: unknown): value is EventType {
  return typeof value === "string" && (EVENT_TYPES as readonly string[]).includes(value);
}
