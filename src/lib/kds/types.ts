import type { AllergenCode } from "@/lib/i18n/allergens";
import type { KdsStation } from "@/lib/realtime/topics";

export type { KdsStation };

/**
 * KDS data shapes shared by the server (snapshot) and the board client.
 * No prices: the kitchen never needs them.
 */

export const KDS_STATIONS: readonly KdsStation[] = ["kitchen", "bar"];

export type KdsItemStatus = "queued" | "preparing" | "ready";
export type KdsCourse = "drink" | "starter" | "main" | "dessert";

export interface KdsModifier {
  groupHu: string;
  labelHu: string;
}

export interface KdsItem {
  id: string;
  orderId: string;
  ticketNo: number;
  source: "guest" | "waiter";
  orderCreatedAt: string;
  tableLabel: string;
  nameHu: string;
  activeQty: number;
  modifiers: KdsModifier[];
  note: string | null;
  allergens: AllergenCode[];
  course: KdsCourse;
  courseStatus: "held" | "fired";
  itemStatus: KdsItemStatus;
  firedAt: string | null;
  startedAt: string | null;
  readyAt: string | null;
  version: number;
}

export interface KdsSnapshot {
  /** Server clock (epoch ms) when the snapshot was built; clients derive a clock offset. */
  serverNow: number;
  warnMinutes: number;
  lateMinutes: number;
  items: KdsItem[];
}

export interface KdsStationMenuItem {
  id: string;
  nameHu: string;
  categoryHu: string;
  isAvailable: boolean;
}

export const VOID_REASONS = ["guest_request", "out_of_stock", "wrong_order", "kitchen_issue"] as const;
export type VoidReason = (typeof VOID_REASONS)[number];

export type KdsActionCode =
  | "unauthorized"
  | "forbidden"
  | "stale"
  | "undo_expired"
  | "invalid_transition"
  | "not_found"
  | "order_not_active"
  | "void_paid"
  | "invalid_input"
  | "unexpected";

/** Result of an item action; `version` / `itemStatus` are the item's new state. */
export type KdsActionResult =
  | { ok: true; itemId: string; version: number; itemStatus: string; courseStatus: "held" | "fired" }
  | { ok: false; code: KdsActionCode };
