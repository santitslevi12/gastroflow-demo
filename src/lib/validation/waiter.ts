import { z } from "zod";
import { orderInputSchema } from "@/lib/validation/guest";
import { REJECT_REASONS } from "@/lib/waiter/types";

/**
 * Waiter input boundaries (CLAUDE.md §2, §3.6). Ids only: the restaurant and
 * the acting staff user always come from the verified session; amounts,
 * statuses and prices never come from the client. Unknown keys are rejected.
 */

const id = z.uuid();
const version = z.number().int().min(1).max(1_000_000);

export const openTableInputSchema = z.object({ tableId: id, qrOrderingEnabled: z.boolean() }).strict();
export const qrInputSchema = z.object({ tableSessionId: id, enabled: z.boolean() }).strict();
export const orderDecisionInputSchema = z.object({ orderId: id }).strict();
export const rejectInputSchema = z.object({ orderId: id, reason: z.enum(REJECT_REASONS) }).strict();
export const fireCourseInputSchema = z.object({ tableSessionId: id, course: z.enum(["main", "dessert"]) }).strict();
export const transferInputSchema = z.object({ tableSessionId: id, toTableId: id }).strict();
export const serviceCallInputSchema = z.object({ serviceCallId: id }).strict();
export const sessionInputSchema = z.object({ tableSessionId: id }).strict();
export const servedInputSchema = z.object({ itemId: id, served: z.boolean(), expectedVersion: version }).strict();
export const waiterOrderInputSchema = z.object({ tableSessionId: id, order: orderInputSchema }).strict();

/** `?session=` of the live endpoint: a UUID or nothing. */
export const liveSessionParamSchema = id.nullable();
