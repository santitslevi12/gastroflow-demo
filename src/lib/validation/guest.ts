import { z } from "zod";

/**
 * Guest input boundaries (CLAUDE.md §2, §3.6). The order payload carries ids,
 * quantities, option ids and a note only: never prices, VAT, names, stations,
 * restaurant/session ids or totals. Unknown keys are rejected.
 */

export const ORDER_NOTE_MAX = 140;
export const ORDER_MAX_LINES = 50;
export const ORDER_MAX_QUANTITY = 99;
export const ORDER_MAX_OPTIONS = 40;

export const orderLineInputSchema = z
  .object({
    menuItemId: z.uuid(),
    quantity: z.number().int().min(1).max(ORDER_MAX_QUANTITY),
    optionIds: z
      .array(z.uuid())
      .max(ORDER_MAX_OPTIONS)
      .refine((ids) => new Set(ids).size === ids.length, "duplicate option"),
    note: z.string().trim().max(ORDER_NOTE_MAX).nullable(),
  })
  .strict();

export const orderInputSchema = z
  .object({
    idempotencyKey: z.uuid(),
    lines: z.array(orderLineInputSchema).min(1).max(ORDER_MAX_LINES),
    mainAfterStarter: z.boolean(),
    dessertNow: z.boolean(),
  })
  .strict();

export type OrderLineInput = z.infer<typeof orderLineInputSchema>;
export type OrderInput = z.infer<typeof orderInputSchema>;

export const SERVICE_CALL_REASONS = ["waiter", "cutlery", "bill"] as const;
export const serviceCallReasonSchema = z.enum(SERVICE_CALL_REASONS);
export type ServiceCallReason = z.infer<typeof serviceCallReasonSchema>;

/** Table-session PIN (4–6 digits, matches the DB check). */
export const sessionPinSchema = z.string().regex(/^[0-9]{4,6}$/);

export const guestLangSchema = z.enum(["hu", "en"]);
