import { z } from "zod";
import { MAX_SPLIT_PAYERS, MAX_TIP_HUF, MIN_SPLIT_PAYERS, PAYMENT_METHODS } from "@/lib/money/calculator";
import { REFUND_REASONS } from "@/lib/waiter/types";

/**
 * Payment input boundaries (CLAUDE.md §3.6, §6). The client sends only the
 * selection (which lines, how many, how the bill is split) and the waiter's
 * choices (method, fee waiver, tip). Prices, open amounts, VAT and totals are
 * always recomputed on the server; `expectedTotalHuf` is only compared with
 * the server's own result so the waiter collects exactly what they saw.
 */

const id = z.uuid();
const huf = z.number().int().min(0).max(100_000_000);

export const quoteSelectionSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("full") }).strict(),
  z
    .object({
      mode: z.literal("items"),
      lines: z
        .array(z.object({ itemId: id, quantity: z.number().int().min(1).max(99) }).strict())
        .min(1)
        .max(200),
    })
    .strict(),
  z
    .object({
      mode: z.literal("equal"),
      itemIds: z.array(id).min(1).max(200),
      payers: z.number().int().min(MIN_SPLIT_PAYERS).max(MAX_SPLIT_PAYERS),
      payerIndex: z.number().int().min(1).max(MAX_SPLIT_PAYERS),
      baseTotalHuf: huf.min(1),
    })
    .strict(),
]);

export const quoteRequestSchema = z
  .object({
    tableSessionId: id,
    selection: quoteSelectionSchema,
    method: z.enum(PAYMENT_METHODS),
    feeWaived: z.boolean(),
    tipHuf: z.number().int().min(0).max(MAX_TIP_HUF),
  })
  .strict();

export const createPaymentInputSchema = quoteRequestSchema
  .extend({
    idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{8,100}$/),
    expectedTotalHuf: huf,
  })
  .strict();

export const refundInputSchema = z.object({ paymentId: id, reason: z.enum(REFUND_REASONS) }).strict();

export type QuoteRequest = z.infer<typeof quoteRequestSchema>;
export type CreatePaymentInput = z.infer<typeof createPaymentInputSchema>;
export type RefundInput = z.infer<typeof refundInputSchema>;
