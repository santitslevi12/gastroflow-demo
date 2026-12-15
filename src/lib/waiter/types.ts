import type { Course, MenuAvailability } from "@/lib/guest/types";
import type { PaymentMethod, PaymentQuote, VatGroup } from "@/lib/money/calculator";
import type { KdsStation } from "@/lib/realtime/topics";
import type { ServiceCallReason } from "@/lib/validation/guest";

/**
 * Waiter POS data shapes shared by the server snapshot and the client
 * (CLAUDE.md §8 Utilitarian surface). Staff-only: the session PIN appears only
 * in the table workspace of `pin_required` restaurants.
 */

export type OrderingMode = "pin_required" | "waiter_approval";

export type WaiterTableState = "free" | "open" | "paying" | "ready" | "pending" | "call";

export interface WaiterSessionSummary {
  id: string;
  status: "open" | "paying";
  qrOrderingEnabled: boolean;
  openedAt: string;
  /** Running total of live (pending/active) orders, cancelled quantities excluded. */
  totalHuf: number;
  pendingOrders: number;
  readyItems: number;
  openCalls: number;
}

export interface WaiterTable {
  id: string;
  number: number;
  label: string;
  zone: string | null;
  capacity: number;
  session: WaiterSessionSummary | null;
}

export interface WaiterCallNote {
  id: string;
  tableSessionId: string;
  tableLabel: string;
  reason: ServiceCallReason;
  createdAt: string;
}

export interface WaiterPendingNote {
  orderId: string;
  ticketNo: number;
  tableSessionId: string;
  tableLabel: string;
  createdAt: string;
  lines: { nameHu: string; quantity: number }[];
  totalHuf: number;
}

export interface WaiterReadyNote {
  itemId: string;
  tableSessionId: string;
  tableLabel: string;
  nameHu: string;
  quantity: number;
  station: KdsStation;
  readyAt: string;
  version: number;
}

export interface WaiterBoard {
  /** Server clock (epoch ms) when the snapshot was built. */
  serverNow: number;
  orderingMode: OrderingMode;
  zones: string[];
  tables: WaiterTable[];
  calls: WaiterCallNote[];
  pending: WaiterPendingNote[];
  ready: WaiterReadyNote[];
}

export type WaiterItemStatus = "queued" | "preparing" | "ready" | "served" | "cancelled";

export interface WorkspaceItem {
  id: string;
  orderId: string;
  ticketNo: number;
  orderStatus: "pending_approval" | "active" | "completed";
  nameHu: string;
  /** Active quantity (quantity − cancelled). */
  quantity: number;
  cancelledQuantity: number;
  lineTotalHuf: number;
  /** Line total minus completed payment allocations (0 for pending orders). */
  openHuf: number;
  unitPriceHuf: number;
  modifiers: string[];
  note: string | null;
  course: Course;
  courseStatus: "held" | "fired";
  itemStatus: WaiterItemStatus;
  version: number;
}

export interface WaiterWorkspace {
  sessionId: string;
  tableId: string;
  tableLabel: string;
  status: "open" | "paying";
  qrOrderingEnabled: boolean;
  /** Only in `pin_required` mode (where guests need it). */
  sessionPin: string | null;
  openedAt: string;
  totalHuf: number;
  items: WorkspaceItem[];
  heldCourses: ("main" | "dessert")[];
  pendingOrders: { orderId: string; ticketNo: number }[];
  /** A starter of a live order is not yet served (coursing toggle, §5.3). */
  hasPendingStarter: boolean;
  /** Unpaid amount of active orders (CLAUDE.md §4 open_huf, summed). */
  openHuf: number;
  /** Paid by completed payments. */
  paidHuf: number;
  payments: WorkspacePayment[];
}

export interface WorkspacePayment {
  id: string;
  method: PaymentMethod;
  status: "completed" | "refunded";
  totalHuf: number;
  createdAt: string;
  refundReason: RefundReason | null;
}

/** Data of one "Pénztári átadólap" (handover sheet). */
export interface HandoverData {
  paymentId: string;
  restaurantName: string;
  timezone: string;
  tableLabel: string;
  createdAt: string;
  method: PaymentMethod;
  status: "completed" | "refunded";
  lines: HandoverLine[];
  itemsGrossHuf: number;
  serviceFeeHuf: number;
  serviceFeeWaived: boolean;
  tipHuf: number;
  roundingHuf: number;
  totalHuf: number;
  vat: VatGroup[];
}

export interface HandoverLine {
  nameHu: string;
  /** Whole pieces paid, or null for a proportional part (equal split). */
  quantity: number | null;
  unitPriceHuf: number;
  vatRate: number;
  amountHuf: number;
}

export const REFUND_REASONS = ["wrong_method", "wrong_amount", "guest_request", "duplicate", "other"] as const;
export type RefundReason = (typeof REFUND_REASONS)[number];

export interface WaiterSnapshot {
  board: WaiterBoard;
  /** The requested session, or null when it is closed / unknown. */
  workspace: WaiterWorkspace | null;
  /** Live "Elfogyott" state for the POS picker (menu topic). */
  availability: MenuAvailability;
}

export const REJECT_REASONS = ["guest_request", "out_of_stock", "wrong_table", "duplicate", "other"] as const;
export type RejectReason = (typeof REJECT_REASONS)[number];

export type WaiterActionCode =
  | "unauthorized"
  | "forbidden"
  | "invalid_input"
  | "not_found"
  | "session_not_open"
  | "order_not_pending"
  | "not_held"
  | "table_occupied"
  | "pending_orders"
  | "open_balance"
  | "stale"
  | "invalid_transition"
  | "undo_expired"
  | "item_unavailable"
  | "option_unavailable"
  | "invalid_selection"
  | "nothing_to_pay"
  | "split_stale"
  | "overpay"
  | "payment_mismatch"
  | "already_refunded"
  | "idempotency_conflict"
  | "unexpected";

export type WaiterFailure = { ok: false; code: WaiterActionCode };

export type OpenTableResult = { ok: true; tableSessionId: string; created: boolean } | WaiterFailure;
export type QrResult = { ok: true; enabled: boolean } | WaiterFailure;
export type ApproveResult = { ok: true; ticketNo: number } | WaiterFailure;
export type FireCourseResult = { ok: true; firedCount: number } | WaiterFailure;
export type TransferResult = { ok: true; qrOrderingEnabled: boolean } | WaiterFailure;
export type CloseResult = { ok: true; qrOrderingEnabled: boolean } | WaiterFailure;
export type ServedResult = { ok: true; version: number; itemStatus: string } | WaiterFailure;
export type SimpleResult = { ok: true } | WaiterFailure;
export type WaiterOrderResult = { ok: true; ticketNo: number; created: boolean } | WaiterFailure;
export type QuoteActionResult = { ok: true; quote: PaymentQuote } | WaiterFailure;
export type PaymentResult =
  | { ok: true; paymentId: string; created: boolean; totalHuf: number; sessionOpenHuf: number }
  | WaiterFailure;
export type RefundResult = { ok: true; sessionOpenHuf: number; sessionStatus: "open" | "paying" } | WaiterFailure;

export interface PosData {
  /** Menu item ids ordered most often in the last 14 days (at most 8). */
  popularItemIds: string[];
}
