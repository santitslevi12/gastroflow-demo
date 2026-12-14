import "server-only";

import { createHash, timingSafeEqual } from "node:crypto";
import { generateSessionToken, hashSessionToken, isSessionTokenFormat } from "@/lib/auth/tokens";
import type { GuestAccess } from "@/lib/guest/types";
import { pctToBasisPoints } from "@/lib/money/calculator";
import { releaseFailureSlot, reserveFailureSlot } from "@/lib/services/rate-limit";
import { getAdminClient } from "@/lib/supabase/admin";
import { qrTokenSchema, slugSchema } from "@/lib/validation/auth";
import { sessionPinSchema } from "@/lib/validation/guest";

/**
 * Guest access at a table (CLAUDE.md §3.5, portable QR boards). Framework-free
 * (cookies live in `src/lib/auth/guest-cookie.ts`), so it is integration-tested.
 *
 * - Guests never open sessions; staff do. Browsing always works.
 * - A gf_guest token is valid only for the table's *current* live session with
 *   QR ordering on; a token of another session (or table) is simply ignored.
 * - waiter_approval: a guest session is issued on page load (join).
 * - pin_required: a guest session is issued only after the session PIN.
 * - Closing a session or switching QR ordering off deletes its guest sessions
 *   (DB trigger, migration 0003).
 */

export const GUEST_SESSION_TTL_SECONDS = 12 * 60 * 60;
/** Joins per ip + table. Generous: a whole demo room shares one office IP. */
export const GUEST_JOIN_MAX = 40;
export const GUEST_JOIN_WINDOW_SECONDS = 10 * 60;
/** Failed session-PIN attempts per ip + QR token (failures only). */
export const GUEST_PIN_MAX_FAILURES = 5;
export const GUEST_PIN_WINDOW_SECONDS = 5 * 60;

export interface GuestRestaurant {
  id: string;
  slug: string;
  name: string;
  orderingMode: "pin_required" | "waiter_approval";
  serviceFeeBasisPoints: number;
  timezone: string;
}

export interface GuestTableContext {
  qrToken: string;
  restaurant: GuestRestaurant;
  table: { id: string; number: number; label: string | null };
  liveSession: { id: string; status: "open" | "paying"; qrOrderingEnabled: boolean } | null;
}

export type GuestAuth =
  | { kind: "browse_only" }
  | { kind: "pin_needed"; tableSessionId: string }
  | { kind: "joinable"; tableSessionId: string }
  | { kind: "joined"; tableSessionId: string; guestSessionId: string; canOrder: boolean };

interface RestaurantRow {
  id: string;
  slug: string;
  name: string;
  ordering_mode: "pin_required" | "waiter_approval";
  service_fee_pct: number | string;
  timezone: string;
  expires_at: string | null;
}

/**
 * Resolves `/r/[slug]/t/[qrToken]` to its restaurant, table and live session.
 * Unknown slug/token, inactive table or expired sandbox → null (neutral 404).
 */
export async function loadGuestTableContext(slug: string, qrToken: string): Promise<GuestTableContext | null> {
  if (!slugSchema.safeParse(slug).success || !qrTokenSchema.safeParse(qrToken).success) return null;
  const db = getAdminClient();

  const { data: restaurantData, error: restaurantError } = await db
    .from("restaurants")
    .select("id, slug, name, ordering_mode, service_fee_pct, timezone, expires_at")
    .eq("slug", slug)
    .maybeSingle();
  if (restaurantError) throw new Error(`loadGuestTableContext restaurant failed: ${restaurantError.message}`);
  const restaurant = restaurantData as RestaurantRow | null;
  if (!restaurant) return null;
  if (restaurant.expires_at !== null && Date.parse(restaurant.expires_at) <= Date.now()) return null;

  const { data: tableData, error: tableError } = await db
    .from("tables")
    .select("id, number, label")
    .eq("restaurant_id", restaurant.id)
    .eq("qr_token", qrToken)
    .eq("is_active", true)
    .maybeSingle();
  if (tableError) throw new Error(`loadGuestTableContext table failed: ${tableError.message}`);
  const table = tableData as { id: string; number: number; label: string | null } | null;
  if (!table) return null;

  const { data: sessionData, error: sessionError } = await db
    .from("table_sessions")
    .select("id, status, qr_ordering_enabled")
    .eq("restaurant_id", restaurant.id)
    .eq("table_id", table.id)
    .in("status", ["open", "paying"])
    .maybeSingle();
  if (sessionError) throw new Error(`loadGuestTableContext session failed: ${sessionError.message}`);
  const session = sessionData as { id: string; status: "open" | "paying"; qr_ordering_enabled: boolean } | null;

  return {
    qrToken,
    restaurant: {
      id: restaurant.id,
      slug: restaurant.slug,
      name: restaurant.name,
      orderingMode: restaurant.ordering_mode,
      serviceFeeBasisPoints: pctToBasisPoints(restaurant.service_fee_pct),
      timezone: restaurant.timezone,
    },
    table,
    liveSession: session
      ? { id: session.id, status: session.status, qrOrderingEnabled: session.qr_ordering_enabled }
      : null,
  };
}

/** What the browser holding `token` (the gf_guest cookie value) may do at this table. */
export async function resolveGuestAuth(ctx: GuestTableContext, token: string | undefined): Promise<GuestAuth> {
  const live = ctx.liveSession;
  if (!live || !live.qrOrderingEnabled) return { kind: "browse_only" };

  if (token && isSessionTokenFormat(token)) {
    const { data, error } = await getAdminClient()
      .from("guest_sessions")
      .select("id, table_session_id, expires_at")
      .eq("restaurant_id", ctx.restaurant.id)
      .eq("token_hash", hashSessionToken(token))
      .maybeSingle();
    if (error) throw new Error(`resolveGuestAuth failed: ${error.message}`);
    const row = data as { id: string; table_session_id: string; expires_at: string } | null;
    if (row && row.table_session_id === live.id && Date.parse(row.expires_at) > Date.now()) {
      return { kind: "joined", tableSessionId: live.id, guestSessionId: row.id, canOrder: live.status === "open" };
    }
  }

  return ctx.restaurant.orderingMode === "waiter_approval"
    ? { kind: "joinable", tableSessionId: live.id }
    : { kind: "pin_needed", tableSessionId: live.id };
}

/** The client-facing view of GuestAuth (no ids). */
export function toGuestAccess(auth: GuestAuth): GuestAccess {
  if (auth.kind === "joined") return { kind: "joined", canOrder: auth.canOrder };
  return { kind: auth.kind };
}

export interface IssuedGuestSession {
  token: string;
  expiresAt: Date;
  guestSessionId: string;
}

async function createGuestSession(restaurantId: string, tableSessionId: string): Promise<IssuedGuestSession> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + GUEST_SESSION_TTL_SECONDS * 1000);
  const { data, error } = await getAdminClient()
    .from("guest_sessions")
    .insert({
      restaurant_id: restaurantId,
      table_session_id: tableSessionId,
      token_hash: hashSessionToken(token),
      expires_at: expiresAt.toISOString(),
    })
    .select("id")
    .single();
  if (error) throw new Error(`createGuestSession failed: ${error.message}`);
  return { token, expiresAt, guestSessionId: (data as { id: string }).id };
}

export function guestJoinRateLimitKey(ip: string, tableId: string): string {
  return `guest-join:${ip}:${tableId}`;
}

export function guestPinRateLimitKey(ip: string, qrToken: string): string {
  return `guest-pin:${ip}:${qrToken}`;
}

export type JoinResult =
  | { ok: true; session: IssuedGuestSession }
  | { ok: false; reason: "not_joinable" | "rate_limited" };

/**
 * waiter_approval only: issues a guest session for the table's open,
 * QR-enabled session. Callers first check that the browser is not joined yet.
 */
export async function joinTable(ctx: GuestTableContext, ip: string): Promise<JoinResult> {
  const live = ctx.liveSession;
  if (!live || !live.qrOrderingEnabled || ctx.restaurant.orderingMode !== "waiter_approval") {
    return { ok: false, reason: "not_joinable" };
  }
  const { data, error } = await getAdminClient().rpc("check_rate_limit", {
    p_key: guestJoinRateLimitKey(ip, ctx.table.id),
    p_max: GUEST_JOIN_MAX,
    p_window_seconds: GUEST_JOIN_WINDOW_SECONDS,
  });
  if (error) throw new Error(`joinTable rate limit failed: ${error.message}`);
  if (data !== true) return { ok: false, reason: "rate_limited" };
  return { ok: true, session: await createGuestSession(ctx.restaurant.id, live.id) };
}

export type PinJoinResult =
  | { ok: true; session: IssuedGuestSession }
  | { ok: false; reason: "unavailable" | "invalid_pin" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

function digest(value: string): Buffer {
  return createHash("sha256").update(value, "utf8").digest();
}

/**
 * pin_required only: verifies the session PIN (failures-only rate limit per
 * ip + QR token, same mechanics as the staff login) and issues a guest session.
 */
export async function joinWithSessionPin(ctx: GuestTableContext, pin: string, ip: string): Promise<PinJoinResult> {
  const live = ctx.liveSession;
  if (!live || !live.qrOrderingEnabled || ctx.restaurant.orderingMode !== "pin_required") {
    return { ok: false, reason: "unavailable" };
  }

  const bucket = guestPinRateLimitKey(ip, ctx.qrToken);
  const limit = await reserveFailureSlot(bucket, GUEST_PIN_MAX_FAILURES, GUEST_PIN_WINDOW_SECONDS);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  if (!sessionPinSchema.safeParse(pin).success) return { ok: false, reason: "invalid_pin" };

  const { data, error } = await getAdminClient()
    .from("table_sessions")
    .select("session_pin")
    .eq("restaurant_id", ctx.restaurant.id)
    .eq("id", live.id)
    .maybeSingle();
  if (error) throw new Error(`joinWithSessionPin lookup failed: ${error.message}`);
  const sessionPin = (data as { session_pin: string | null } | null)?.session_pin ?? null;
  if (!sessionPin || !timingSafeEqual(digest(sessionPin), digest(pin))) {
    return { ok: false, reason: "invalid_pin" };
  }

  await releaseFailureSlot(bucket, GUEST_PIN_WINDOW_SECONDS);
  return { ok: true, session: await createGuestSession(ctx.restaurant.id, live.id) };
}
