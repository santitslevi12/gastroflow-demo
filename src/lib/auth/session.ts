import "server-only";

import { isStaffRole, type StaffRole } from "@/lib/auth/roles";
import { generateSessionToken, hashSessionToken, isSessionTokenFormat } from "@/lib/auth/tokens";
import { getRestaurantBySlug, type RestaurantSummary } from "@/lib/services/restaurants";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Revocable staff sessions (CLAUDE.md §3.4). Framework-free: cookies and
 * redirects live in `guards.ts`, so this module is unit/integration testable.
 */

export const STAFF_SESSION_TTL_SECONDS = 8 * 60 * 60;
/** last_seen_at is refreshed at most this often per session. */
const LAST_SEEN_THROTTLE_MS = 5 * 60 * 1000;

export interface StaffIdentity {
  sessionId: string;
  staffId: string;
  name: string;
  role: StaffRole;
  restaurant: RestaurantSummary;
}

export type StaffAuthFailure =
  | "restaurant_not_found"
  | "no_session"
  | "revoked"
  | "expired"
  | "tenant_mismatch"
  | "staff_inactive"
  | "role_forbidden";

export type StaffAuthResult = { ok: true; identity: StaffIdentity } | { ok: false; reason: StaffAuthFailure };

interface SessionRow {
  id: string;
  restaurant_id: string;
  expires_at: string;
  revoked_at: string | null;
  last_seen_at: string;
  staff: { id: string; name: string; role: string; is_active: boolean } | null;
}

export async function createStaffSession(
  restaurantId: string,
  staffId: string,
): Promise<{ token: string; expiresAt: Date }> {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + STAFF_SESSION_TTL_SECONDS * 1000);
  const { error } = await getAdminClient().from("staff_sessions").insert({
    restaurant_id: restaurantId,
    staff_id: staffId,
    token_hash: hashSessionToken(token),
    expires_at: expiresAt.toISOString(),
  });
  if (error) throw new Error(`createStaffSession failed: ${error.message}`);
  return { token, expiresAt };
}

/** Logout: revokes the session behind this cookie value (no-op if unknown). */
export async function revokeSessionByToken(token: string): Promise<void> {
  if (!isSessionTokenFormat(token)) return;
  const { error } = await getAdminClient()
    .from("staff_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("token_hash", hashSessionToken(token))
    .is("revoked_at", null);
  if (error) throw new Error(`revokeSessionByToken failed: ${error.message}`);
}

/** Revokes every live session of one staff user (PIN change, deactivation). */
export async function revokeAllSessionsForStaff(restaurantId: string, staffId: string): Promise<void> {
  const { error } = await getAdminClient()
    .from("staff_sessions")
    .update({ revoked_at: new Date().toISOString() })
    .eq("restaurant_id", restaurantId)
    .eq("staff_id", staffId)
    .is("revoked_at", null);
  if (error) throw new Error(`revokeAllSessionsForStaff failed: ${error.message}`);
}

/**
 * Full guard check: session by token hash → not revoked/expired → session
 * belongs to the restaurant resolved from the URL slug → staff active → role
 * allowed. The restaurant always comes from the slug, never from the client.
 */
export async function authenticateStaff(input: {
  slug: string;
  token: string | undefined;
  roles: readonly StaffRole[];
}): Promise<StaffAuthResult> {
  const restaurant = await getRestaurantBySlug(input.slug);
  if (!restaurant) return { ok: false, reason: "restaurant_not_found" };
  if (!input.token || !isSessionTokenFormat(input.token)) return { ok: false, reason: "no_session" };

  const client = getAdminClient();
  const { data, error } = await client
    .from("staff_sessions")
    .select("id, restaurant_id, expires_at, revoked_at, last_seen_at, staff:staff_users!inner(id, name, role, is_active)")
    .eq("token_hash", hashSessionToken(input.token))
    .maybeSingle();
  if (error) throw new Error(`authenticateStaff failed: ${error.message}`);
  const session = data as SessionRow | null;

  if (!session || !session.staff) return { ok: false, reason: "no_session" };
  if (session.revoked_at !== null) return { ok: false, reason: "revoked" };
  const now = Date.now();
  if (Date.parse(session.expires_at) <= now) return { ok: false, reason: "expired" };
  if (session.restaurant_id !== restaurant.id) return { ok: false, reason: "tenant_mismatch" };
  if (!session.staff.is_active) return { ok: false, reason: "staff_inactive" };
  const role = session.staff.role;
  if (!isStaffRole(role) || !input.roles.includes(role)) return { ok: false, reason: "role_forbidden" };

  if (now - Date.parse(session.last_seen_at) > LAST_SEEN_THROTTLE_MS) {
    await client.from("staff_sessions").update({ last_seen_at: new Date(now).toISOString() }).eq("id", session.id);
  }

  return {
    ok: true,
    identity: { sessionId: session.id, staffId: session.staff.id, name: session.staff.name, role, restaurant },
  };
}
