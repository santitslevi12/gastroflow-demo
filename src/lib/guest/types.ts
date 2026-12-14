import type { AllergenCode } from "@/lib/i18n/allergens";
import type { ServiceCallReason } from "@/lib/validation/guest";

/**
 * Client-safe shapes for the guest menu (CLAUDE.md §3.5). Produced by the
 * server (page render and the `/live` endpoint); contain nothing a guest may
 * not see: no PINs, no staff, no other tables, no revenue.
 */

export type Course = "drink" | "starter" | "main" | "dessert";

export interface GuestModifierOption {
  id: string;
  labelHu: string;
  labelEn: string | null;
  priceDeltaHuf: number;
  allergens: AllergenCode[];
  isAvailable: boolean;
}

export interface GuestModifierGroup {
  id: string;
  nameHu: string;
  nameEn: string | null;
  minSelect: number;
  maxSelect: number;
  options: GuestModifierOption[];
}

export interface GuestMenuItem {
  id: string;
  nameHu: string;
  nameEn: string | null;
  descriptionHu: string | null;
  descriptionEn: string | null;
  priceHuf: number;
  allergens: AllergenCode[];
  isAvailable: boolean;
  imageUrl: string | null;
  course: Course;
  groups: GuestModifierGroup[];
}

export interface GuestCategory {
  id: string;
  nameHu: string;
  nameEn: string | null;
  course: Course;
  items: GuestMenuItem[];
}

export interface GuestMenu {
  categories: GuestCategory[];
}

export interface MenuAvailability {
  unavailableItemIds: string[];
  unavailableOptionIds: string[];
}

/**
 * What this browser may do at this table right now.
 * - browse_only: no live session, or QR ordering off → menu only.
 * - pin_needed:  pin_required mode, session open + QR on, no gf_guest yet.
 * - joinable:    waiter_approval mode, session open + QR on, no gf_guest yet
 *                (the client calls the join action on load).
 * - joined:      valid gf_guest for the table's current session. canOrder is
 *                false while the session is "paying".
 */
export type GuestAccess =
  | { kind: "browse_only" }
  | { kind: "pin_needed" }
  | { kind: "joinable" }
  | { kind: "joined"; canOrder: boolean };

export type GuestItemDisplayStatus =
  | "pending_approval"
  | "rejected"
  | "cancelled"
  | "held"
  | "queued"
  | "preparing"
  | "ready"
  | "served";

export interface TableOrderLine {
  id: string;
  nameHu: string;
  nameEn: string | null;
  quantity: number;
  unitPriceHuf: number;
  lineTotalHuf: number;
  modifiers: { labelHu: string; labelEn: string | null }[];
  note: string | null;
  status: GuestItemDisplayStatus;
}

export interface TableOrder {
  id: string;
  ticketNo: number;
  createdAt: string;
  status: "pending_approval" | "active" | "rejected" | "completed";
  lines: TableOrderLine[];
}

export interface TableOrdersView {
  orders: TableOrder[];
  subtotalHuf: number;
  serviceFeeHuf: number;
  serviceFeeBasisPoints: number;
  /** A starter in a live order is not yet served (drives the coursing toggle). */
  hasPendingStarter: boolean;
}

export interface GuestSnapshot {
  access: GuestAccess;
  /** Broadcast topics; the session topic only once joined. */
  topics: { menu: string; session: string | null };
  availability: MenuAvailability;
  table: TableOrdersView | null;
  openCalls: ServiceCallReason[];
}

export type OrderErrorCode =
  | "no_access"
  | "session_closed"
  | "item_unavailable"
  | "option_unavailable"
  | "invalid_selection"
  | "rate_limited"
  | "unexpected";

export type SubmitOrderResult =
  | { ok: true; ticketNo: number; status: "pending_approval" | "active"; created: boolean }
  | { ok: false; code: OrderErrorCode };
