import "server-only";

import { findPinMatch, hashPin, isPinFormat, isTrivialPin } from "@/lib/auth/pin";
import { revokeAllSessionsForStaff } from "@/lib/auth/session";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Staff PIN rules and revocation (CLAUDE.md §3.4). The staff-management UI is
 * built in the admin phase; these services exist now because revocation and
 * PIN uniqueness are part of the auth core. `restaurantId` always comes from a
 * verified session, never from client input.
 */

export type PinRuleError = "GF_PIN_FORMAT" | "GF_PIN_TRIVIAL" | "GF_PIN_TAKEN";
export type StaffServiceResult = { ok: true } | { ok: false; code: PinRuleError | "GF_NOT_FOUND" };

const MAX_STAFF_PER_RESTAURANT = 100;

/**
 * Checks a candidate PIN for a real (non-seed) staff user: four digits, not
 * trivial, and not matching any *other* active staff of the same restaurant.
 */
export async function checkPinAvailable(
  restaurantId: string,
  pin: string,
  options: { excludeStaffId?: string } = {},
): Promise<{ ok: true } | { ok: false; code: PinRuleError }> {
  if (!isPinFormat(pin)) return { ok: false, code: "GF_PIN_FORMAT" };
  if (isTrivialPin(pin)) return { ok: false, code: "GF_PIN_TRIVIAL" };

  let query = getAdminClient()
    .from("staff_users")
    .select("id, pin_hash")
    .eq("restaurant_id", restaurantId)
    .eq("is_active", true)
    .limit(MAX_STAFF_PER_RESTAURANT);
  if (options.excludeStaffId) query = query.neq("id", options.excludeStaffId);
  const { data, error } = await query;
  if (error) throw new Error(`checkPinAvailable failed: ${error.message}`);

  const conflict = await findPinMatch(pin, (data ?? []) as { id: string; pin_hash: string }[]);
  return conflict ? { ok: false, code: "GF_PIN_TAKEN" } : { ok: true };
}

/** Sets a new PIN (after the PIN rules) and revokes all of the user's sessions. */
export async function changeStaffPin(restaurantId: string, staffId: string, newPin: string): Promise<StaffServiceResult> {
  const available = await checkPinAvailable(restaurantId, newPin, { excludeStaffId: staffId });
  if (!available.ok) return available;

  const { data, error } = await getAdminClient()
    .from("staff_users")
    .update({ pin_hash: await hashPin(newPin) })
    .eq("restaurant_id", restaurantId)
    .eq("id", staffId)
    .select("id");
  if (error) throw new Error(`changeStaffPin failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "GF_NOT_FOUND" };

  await revokeAllSessionsForStaff(restaurantId, staffId);
  return { ok: true };
}

/** Deactivates (soft-deletes) a staff user and revokes all of their sessions. */
export async function deactivateStaff(restaurantId: string, staffId: string): Promise<StaffServiceResult> {
  const { data, error } = await getAdminClient()
    .from("staff_users")
    .update({ is_active: false })
    .eq("restaurant_id", restaurantId)
    .eq("id", staffId)
    .select("id");
  if (error) throw new Error(`deactivateStaff failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "GF_NOT_FOUND" };

  await revokeAllSessionsForStaff(restaurantId, staffId);
  return { ok: true };
}
