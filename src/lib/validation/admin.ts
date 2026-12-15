import { z } from "zod";
import { isEventType, type EventType } from "@/lib/admin/event-types";
import { isBusinessDate } from "@/lib/time/business-day";
import { ALLERGEN_CODES } from "@/lib/i18n/allergens";

/**
 * Admin input boundaries (CLAUDE.md §2, §3.6). Ids and editable fields only:
 * the restaurant always comes from the verified admin session. Every schema is
 * `.strict()`, so unknown keys (e.g. `restaurantId`, `is_demo`, `expires_at`)
 * reject the whole input. `is_demo` / `expires_at` are not editable through
 * any admin input.
 */

const id = z.uuid();
const sortOrder = z.number().int().min(-100_000).max(100_000);

/** Required trimmed text with a length window. */
function text(max: number) {
  return z.string().trim().min(1).max(max);
}

/** Optional text: "" / whitespace / null → null. */
function optionalText(max: number) {
  return z
    .union([z.string(), z.null()])
    .transform((value) => (value === null ? null : value.trim() || null))
    .pipe(z.string().max(max).nullable());
}

const allergens = z
  .array(z.enum(ALLERGEN_CODES))
  .max(ALLERGEN_CODES.length)
  .transform((list) => [...new Set(list)]);

export const idInputSchema = z.object({ id }).strict();

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------

export const categoryInputSchema = z
  .object({
    id: id.optional(),
    nameHu: text(80),
    nameEn: optionalText(80),
    station: z.enum(["kitchen", "bar"]),
    defaultCourse: z.enum(["drink", "starter", "main", "dessert"]),
    sortOrder,
    isActive: z.boolean(),
  })
  .strict();

const imageUrl = z
  .union([z.string(), z.null()])
  .transform((value) => (value === null ? null : value.trim() || null))
  .pipe(
    z
      .string()
      .max(1000)
      .regex(/^https:\/\/[^\s]+$/)
      .refine((value) => URL.canParse(value))
      .nullable(),
  );

export const menuItemInputSchema = z
  .object({
    id: id.optional(),
    categoryId: id,
    nameHu: text(120),
    nameEn: optionalText(120),
    descriptionHu: optionalText(500),
    descriptionEn: optionalText(500),
    priceHuf: z.number().int().min(1).max(10_000_000),
    vatRate: z.union([z.literal(5), z.literal(27)]),
    allergens,
    isAvailable: z.boolean(),
    imageUrl,
    sortOrder,
    isActive: z.boolean(),
  })
  .strict();

export const modifierGroupInputSchema = z
  .object({
    id: id.optional(),
    menuItemId: id,
    nameHu: text(80),
    nameEn: optionalText(80),
    minSelect: z.number().int().min(0).max(20),
    maxSelect: z.number().int().min(1).max(20),
    sortOrder,
  })
  .strict();

export const modifierOptionInputSchema = z
  .object({
    id: id.optional(),
    groupId: id,
    labelHu: text(80),
    labelEn: optionalText(80),
    priceDeltaHuf: z.number().int().min(-1_000_000).max(1_000_000),
    allergens,
    isAvailable: z.boolean(),
    sortOrder,
  })
  .strict();

// ---------------------------------------------------------------------------
// Tables
// ---------------------------------------------------------------------------

export const tableInputSchema = z
  .object({
    id: id.optional(),
    number: z.number().int().min(1).max(9999),
    label: optionalText(40),
    zone: optionalText(40),
    capacity: z.number().int().min(1).max(50),
    isActive: z.boolean(),
  })
  .strict();

// ---------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------

const role = z.enum(["admin", "waiter", "kitchen", "bar"]);
/** Format only; trivial/uniqueness rules are checked by the service. */
const pin = z.string().regex(/^[0-9]{4}$/);

export const staffCreateInputSchema = z.object({ name: text(60), role, pin }).strict();
export const staffUpdateInputSchema = z.object({ id, name: text(60), role }).strict();
/** PIN reset, and reactivation (which always sets a new PIN: hashes cannot be compared). */
export const staffPinInputSchema = z.object({ id, pin }).strict();

// ---------------------------------------------------------------------------
// Settings
// ---------------------------------------------------------------------------

/**
 * Service fee percentage as typed by the admin ("10", "12,5", "7.25"), parsed
 * to integer basis points without floats. 0–15 %, at most two decimals.
 */
export const serviceFeePctSchema = z
  .string()
  .trim()
  .regex(/^[0-9]{1,2}([.,][0-9]{1,2})?$/)
  .transform((value) => {
    const [whole, fraction = ""] = value.replace(",", ".").split(".");
    return Number(whole) * 100 + Number(fraction.padEnd(2, "0"));
  })
  .refine((basisPoints) => basisPoints >= 0 && basisPoints <= 1500);

/** Basis points → numeric(4,2) literal, e.g. 1250 → "12.50". */
export function basisPointsToPctText(basisPoints: number): string {
  const whole = Math.trunc(basisPoints / 100);
  const fraction = String(basisPoints % 100).padStart(2, "0");
  return `${whole}.${fraction}`;
}

export const settingsInputSchema = z
  .object({
    name: text(120),
    orderingMode: z.enum(["pin_required", "waiter_approval"]),
    serviceFeePct: serviceFeePctSchema,
    businessDayCutoffHour: z.number().int().min(0).max(11),
    kdsWarnMinutes: z.number().int().min(1).max(240),
    kdsLateMinutes: z.number().int().min(2).max(480),
  })
  .strict();

export type CategoryInput = z.infer<typeof categoryInputSchema>;
export type MenuItemInput = z.infer<typeof menuItemInputSchema>;
export type ModifierGroupInput = z.infer<typeof modifierGroupInputSchema>;
export type ModifierOptionInput = z.infer<typeof modifierOptionInputSchema>;
export type TableInput = z.infer<typeof tableInputSchema>;
export type StaffCreateInput = z.infer<typeof staffCreateInputSchema>;
export type StaffUpdateInput = z.infer<typeof staffUpdateInputSchema>;
export type SettingsInput = z.infer<typeof settingsInputSchema>;

// ---------------------------------------------------------------------------
// Event log query (URL search params). Invalid values are dropped, not errors:
// a hand-edited URL simply shows the unfiltered log.
// ---------------------------------------------------------------------------

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;

export interface EventLogQuery {
  date: string | null;
  type: EventType | null;
  staffId: string | null;
  cursor: { createdAt: string; id: string } | null;
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function parseEventLogQuery(params: Record<string, string | string[] | undefined>): EventLogQuery {
  const date = single(params.date);
  const type = single(params.type);
  const staff = single(params.staff);
  const cursor = single(params.c);
  let parsedCursor: EventLogQuery["cursor"] = null;
  if (cursor) {
    const separator = cursor.lastIndexOf("~");
    const createdAt = cursor.slice(0, separator);
    const id = cursor.slice(separator + 1);
    if (separator > 0 && TIMESTAMP_RE.test(createdAt) && !Number.isNaN(Date.parse(createdAt)) && UUID_RE.test(id)) {
      parsedCursor = { createdAt, id: id.toLowerCase() };
    }
  }
  return {
    date: isBusinessDate(date) ? date : null,
    type: isEventType(type) ? type : null,
    staffId: staff && UUID_RE.test(staff) ? staff.toLowerCase() : null,
    cursor: parsedCursor,
  };
}

export function serializeEventCursor(createdAt: string, id: string): string {
  return `${createdAt}~${id}`;
}
