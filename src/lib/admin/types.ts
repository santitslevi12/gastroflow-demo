import type { AllergenCode } from "@/lib/i18n/allergens";

/**
 * Admin data shapes shared by the server pages and the client editors
 * (CLAUDE.md §8 Utilitarian surface). Staff-only; never contains PIN hashes.
 */

export type Station = "kitchen" | "bar";
export type Course = "drink" | "starter" | "main" | "dessert";
export type AdminRole = "admin" | "waiter" | "kitchen" | "bar";
export type OrderingMode = "pin_required" | "waiter_approval";

export interface AdminOption {
  id: string;
  groupId: string;
  labelHu: string;
  labelEn: string | null;
  priceDeltaHuf: number;
  allergens: AllergenCode[];
  isAvailable: boolean;
  sortOrder: number;
}

export interface AdminGroup {
  id: string;
  menuItemId: string;
  nameHu: string;
  nameEn: string | null;
  minSelect: number;
  maxSelect: number;
  sortOrder: number;
  options: AdminOption[];
}

export interface AdminMenuItem {
  id: string;
  categoryId: string;
  nameHu: string;
  nameEn: string | null;
  descriptionHu: string | null;
  descriptionEn: string | null;
  priceHuf: number;
  vatRate: 5 | 27;
  allergens: AllergenCode[];
  isAvailable: boolean;
  imageUrl: string | null;
  sortOrder: number;
  isActive: boolean;
  groups: AdminGroup[];
}

export interface AdminCategory {
  id: string;
  nameHu: string;
  nameEn: string | null;
  station: Station;
  defaultCourse: Course;
  sortOrder: number;
  isActive: boolean;
  items: AdminMenuItem[];
}

export interface AdminTable {
  id: string;
  number: number;
  label: string | null;
  zone: string | null;
  capacity: number;
  qrToken: string;
  isActive: boolean;
  hasLiveSession: boolean;
}

export interface AdminStaffMember {
  id: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  isSelf: boolean;
}

export interface AdminSettings {
  name: string;
  orderingMode: OrderingMode;
  /** numeric(4,2) as text, e.g. "10.00" — never parsed to a float. */
  serviceFeePct: string;
  businessDayCutoffHour: number;
  kdsWarnMinutes: number;
  kdsLateMinutes: number;
}

export type AdminActionCode =
  | "invalid_input"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "number_taken"
  | "table_in_use"
  | "pin_format"
  | "pin_trivial"
  | "pin_taken"
  | "self_lockout"
  | "last_admin"
  | "price_invalid"
  | "select_range"
  | "thresholds";

export type AdminFailure = { ok: false; code: AdminActionCode };
export type AdminResult = { ok: true } | AdminFailure;
export type AdminSaveResult = { ok: true; id: string } | AdminFailure;
