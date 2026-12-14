"use server";

import { cookies, headers } from "next/headers";
import { clientIpFromHeaders } from "@/lib/auth/client-ip";
import { readGuestToken, setGuestCookie } from "@/lib/auth/guest-cookie";
import { GUEST_LANG_COOKIE } from "@/lib/i18n/guest";
import {
  joinTable,
  joinWithSessionPin,
  loadGuestTableContext,
  resolveGuestAuth,
} from "@/lib/services/guest-access";
import { submitGuestOrder, type SubmitOrderResult } from "@/lib/services/orders";
import { createGuestServiceCall, type ServiceCallResult } from "@/lib/services/service-calls";
import { guestLangSchema } from "@/lib/validation/guest";

/**
 * Guest Server Actions (CLAUDE.md §3.5). Thin wrappers: the restaurant, table
 * and session are always resolved from (slug, qrToken) + the gf_guest cookie,
 * never taken from the client. Results are codes; the client localizes them.
 */

async function clientIp(): Promise<string> {
  return clientIpFromHeaders(await headers());
}

export type JoinActionResult = { ok: true } | { ok: false; reason: "not_joinable" | "rate_limited" | "not_found" };

/** waiter_approval: issue gf_guest on page load (no-op when already joined). */
export async function joinTableAction(slug: string, qrToken: string): Promise<JoinActionResult> {
  const ctx = await loadGuestTableContext(slug, qrToken);
  if (!ctx) return { ok: false, reason: "not_found" };
  const auth = await resolveGuestAuth(ctx, await readGuestToken());
  if (auth.kind === "joined") return { ok: true };
  if (auth.kind !== "joinable") return { ok: false, reason: "not_joinable" };

  const result = await joinTable(ctx, await clientIp());
  if (!result.ok) return result;
  await setGuestCookie(slug, qrToken, result.session.token, result.session.expiresAt);
  return { ok: true };
}

export type PinActionResult =
  | { ok: true }
  | { ok: false; reason: "unavailable" | "invalid_pin" | "not_found" | "unexpected" }
  | { ok: false; reason: "rate_limited"; retryAfterMinutes: number };

/** pin_required: verify the session PIN and issue gf_guest. */
export async function submitSessionPinAction(slug: string, qrToken: string, pin: unknown): Promise<PinActionResult> {
  try {
    const ctx = await loadGuestTableContext(slug, qrToken);
    if (!ctx) return { ok: false, reason: "not_found" };
    const auth = await resolveGuestAuth(ctx, await readGuestToken());
    if (auth.kind === "joined") return { ok: true };

    const result = await joinWithSessionPin(ctx, typeof pin === "string" ? pin : "", await clientIp());
    if (!result.ok) {
      if (result.reason === "rate_limited") {
        return { ok: false, reason: "rate_limited", retryAfterMinutes: Math.ceil(result.retryAfterSeconds / 60) };
      }
      return { ok: false, reason: result.reason };
    }
    await setGuestCookie(slug, qrToken, result.session.token, result.session.expiresAt);
    return { ok: true };
  } catch (error) {
    console.error("submitSessionPinAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, reason: "unexpected" };
  }
}

/**
 * Submit the cart. The client generates the idempotency key per submit attempt
 * and reuses it on retry; a duplicate returns the original order.
 */
export async function submitOrderAction(slug: string, qrToken: string, order: unknown): Promise<SubmitOrderResult> {
  try {
    const ctx = await loadGuestTableContext(slug, qrToken);
    if (!ctx) return { ok: false, code: "no_access" };
    const auth = await resolveGuestAuth(ctx, await readGuestToken());
    return await submitGuestOrder({ ctx, auth, order, ip: await clientIp() });
  } catch (error) {
    console.error("submitOrderAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, code: "unexpected" };
  }
}

export type ServiceCallActionResult = ServiceCallResult | { ok: false; code: "unexpected" };

export async function serviceCallAction(
  slug: string,
  qrToken: string,
  reason: unknown,
): Promise<ServiceCallActionResult> {
  try {
    const ctx = await loadGuestTableContext(slug, qrToken);
    if (!ctx) return { ok: false, code: "no_access" };
    const auth = await resolveGuestAuth(ctx, await readGuestToken());
    return await createGuestServiceCall({ ctx, auth, reason });
  } catch (error) {
    console.error("serviceCallAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, code: "unexpected" };
  }
}

/** HU | EN toggle, persisted for a year (not sensitive, readable by SSR). */
export async function setGuestLanguageAction(lang: unknown): Promise<void> {
  const parsed = guestLangSchema.safeParse(lang);
  if (!parsed.success) return;
  (await cookies()).set(GUEST_LANG_COOKIE, parsed.data, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 365 * 24 * 60 * 60,
  });
}
