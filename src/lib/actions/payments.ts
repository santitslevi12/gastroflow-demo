"use server";

import { withWaiterActor } from "@/lib/auth/with-staff-actor";
import { createPayment, getPaymentQuote, refundPayment } from "@/lib/services/payments";
import { createPaymentInputSchema, quoteRequestSchema, refundInputSchema } from "@/lib/validation/payments";
import type { PaymentResult, QuoteActionResult, RefundResult } from "@/lib/waiter/types";

/**
 * Payment Server Actions (waiter or admin). The restaurant and staff user come
 * from the verified session; the server recomputes every amount.
 */

export async function getPaymentQuoteAction(slug: string, input: unknown): Promise<QuoteActionResult> {
  return withWaiterActor(slug, quoteRequestSchema, input, (actor, data) => getPaymentQuote(actor.restaurantId, data));
}

export async function createPaymentAction(slug: string, input: unknown): Promise<PaymentResult> {
  return withWaiterActor(slug, createPaymentInputSchema, input, (actor, data) => createPayment({ ...actor, ...data }));
}

export async function refundPaymentAction(slug: string, input: unknown): Promise<RefundResult> {
  return withWaiterActor(slug, refundInputSchema, input, (actor, data) => refundPayment({ ...actor, ...data }));
}
