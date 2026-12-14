import "server-only";

import { findPinMatch, isPinFormat } from "@/lib/auth/pin";
import { isStaffRole, type StaffRole } from "@/lib/auth/roles";
import { createStaffSession } from "@/lib/auth/session";
import { releaseFailureSlot, reserveFailureSlot } from "@/lib/services/rate-limit";
import { getRestaurantBySlug } from "@/lib/services/restaurants";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Staff PIN login (CLAUDE.md §3.4, §3.7).
 *
 * Only *failed* attempts count, per `ip + slug`: max 5 failures per 5-minute
 * window, after which every attempt (even with a correct PIN) is refused
 * without being counted. A successful login never resets the bucket, so
 * knowing one valid PIN does not buy extra guesses at another one.
 *
 * Mechanics (atomic under parallel guessing): reserve a failure slot before
 * the PIN check; on success, release exactly that slot again.
 */

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_WINDOW_SECONDS = 5 * 60;
/** Upper bound on staff rows verified per login (staff lists are small). */
const MAX_STAFF_PER_RESTAURANT = 100;

export function loginRateLimitKey(ip: string, slug: string): string {
  return `staff-login:${ip}:${slug}`;
}

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date; role: StaffRole; staffId: string }
  | { ok: false; reason: "restaurant_not_found" }
  | { ok: false; reason: "invalid_pin" }
  | { ok: false; reason: "rate_limited"; retryAfterSeconds: number };

interface StaffRow {
  id: string;
  role: string;
  pin_hash: string;
}

export async function loginWithPin(input: { slug: string; pin: string; ip: string }): Promise<LoginResult> {
  const restaurant = await getRestaurantBySlug(input.slug);
  if (!restaurant) return { ok: false, reason: "restaurant_not_found" };

  const bucket = loginRateLimitKey(input.ip, restaurant.slug);
  const limit = await reserveFailureSlot(bucket, LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECONDS);
  if (!limit.allowed) return { ok: false, reason: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  if (!isPinFormat(input.pin)) return { ok: false, reason: "invalid_pin" };

  const { data, error } = await getAdminClient()
    .from("staff_users")
    .select("id, role, pin_hash")
    .eq("restaurant_id", restaurant.id)
    .eq("is_active", true)
    .order("created_at", { ascending: true })
    .limit(MAX_STAFF_PER_RESTAURANT);
  if (error) throw new Error(`loginWithPin staff lookup failed: ${error.message}`);

  const match = await findPinMatch(input.pin, (data ?? []) as StaffRow[]);
  if (!match || !isStaffRole(match.role)) return { ok: false, reason: "invalid_pin" };

  // Success: give back this attempt's slot. Earlier failures stay counted.
  await releaseFailureSlot(bucket, LOGIN_WINDOW_SECONDS);
  const { token, expiresAt } = await createStaffSession(restaurant.id, match.id);
  return { ok: true, token, expiresAt, role: match.role, staffId: match.id };
}
