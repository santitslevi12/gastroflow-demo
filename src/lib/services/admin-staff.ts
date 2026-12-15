import "server-only";

import type { AdminActionCode, AdminResult, AdminRole, AdminSaveResult, AdminStaffMember } from "@/lib/admin/types";
import { hashPin } from "@/lib/auth/pin";
import { revokeAllSessionsForStaff } from "@/lib/auth/session";
import { checkPinAvailable, changeStaffPin, deactivateStaff, type PinRuleError } from "@/lib/services/staff";
import { getAdminClient } from "@/lib/supabase/admin";
import type { StaffCreateInput, StaffUpdateInput } from "@/lib/validation/admin";

/**
 * Admin staff management (Személyzet, CLAUDE.md §3.4). PIN rules (format,
 * trivial, unique among active staff) are enforced on create, reset and
 * reactivation. Deactivation, PIN change and role change revoke every session
 * of that user. An admin cannot lock themself out, and the restaurant always
 * keeps at least one active admin.
 */

const MAX_STAFF = 200;

const PIN_CODES: Record<PinRuleError, AdminActionCode> = {
  GF_PIN_FORMAT: "pin_format",
  GF_PIN_TRIVIAL: "pin_trivial",
  GF_PIN_TAKEN: "pin_taken",
};

interface StaffRow {
  id: string;
  name: string;
  role: AdminRole;
  is_active: boolean;
}

export async function getAdminStaff(restaurantId: string, selfId: string): Promise<AdminStaffMember[]> {
  const { data, error } = await getAdminClient()
    .from("staff_users")
    .select("id, name, role, is_active")
    .eq("restaurant_id", restaurantId)
    .limit(MAX_STAFF);
  if (error) throw new Error(`getAdminStaff failed: ${error.message}`);
  return ((data ?? []) as StaffRow[])
    .map((row) => ({ id: row.id, name: row.name, role: row.role, isActive: row.is_active, isSelf: row.id === selfId }))
    .sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name, "hu"));
}

async function loadStaff(restaurantId: string, staffId: string): Promise<StaffRow | null> {
  const { data, error } = await getAdminClient()
    .from("staff_users")
    .select("id, name, role, is_active")
    .eq("restaurant_id", restaurantId)
    .eq("id", staffId)
    .maybeSingle();
  if (error) throw new Error(`loadStaff failed: ${error.message}`);
  return (data as StaffRow | null) ?? null;
}

async function activeAdminCount(restaurantId: string): Promise<number> {
  const { count, error } = await getAdminClient()
    .from("staff_users")
    .select("id", { count: "exact", head: true })
    .eq("restaurant_id", restaurantId)
    .eq("role", "admin")
    .eq("is_active", true);
  if (error) throw new Error(`activeAdminCount failed: ${error.message}`);
  return count ?? 0;
}

/** True when removing this user's admin rights would leave no active admin. */
async function isLastActiveAdmin(restaurantId: string, staff: StaffRow): Promise<boolean> {
  return staff.role === "admin" && staff.is_active && (await activeAdminCount(restaurantId)) <= 1;
}

export async function createStaff(restaurantId: string, input: StaffCreateInput): Promise<AdminSaveResult> {
  const available = await checkPinAvailable(restaurantId, input.pin);
  if (!available.ok) return { ok: false, code: PIN_CODES[available.code] };
  const { data, error } = await getAdminClient()
    .from("staff_users")
    .insert({
      restaurant_id: restaurantId,
      name: input.name,
      role: input.role,
      pin_hash: await hashPin(input.pin),
      is_active: true,
    })
    .select("id")
    .single();
  if (error) throw new Error(`createStaff failed: ${error.message}`);
  return { ok: true, id: (data as { id: string }).id };
}

/** Name and role. A role change revokes the user's sessions (new rights on next login). */
export async function updateStaff(restaurantId: string, actorId: string, input: StaffUpdateInput): Promise<AdminResult> {
  const staff = await loadStaff(restaurantId, input.id);
  if (!staff) return { ok: false, code: "not_found" };
  const roleChanged = staff.role !== input.role;
  if (roleChanged && staff.id === actorId) return { ok: false, code: "self_lockout" };
  if (roleChanged && (await isLastActiveAdmin(restaurantId, staff))) return { ok: false, code: "last_admin" };

  const { error } = await getAdminClient()
    .from("staff_users")
    .update({ name: input.name, role: input.role })
    .eq("restaurant_id", restaurantId)
    .eq("id", input.id);
  if (error) throw new Error(`updateStaff failed: ${error.message}`);
  if (roleChanged) await revokeAllSessionsForStaff(restaurantId, input.id);
  return { ok: true };
}

/** PIN reset (PIN rules + revocation via changeStaffPin). */
export async function resetStaffPin(restaurantId: string, staffId: string, pin: string): Promise<AdminResult> {
  const result = await changeStaffPin(restaurantId, staffId, pin);
  if (result.ok) return result;
  return { ok: false, code: result.code === "GF_NOT_FOUND" ? "not_found" : PIN_CODES[result.code] };
}

export async function deactivateStaffMember(restaurantId: string, actorId: string, staffId: string): Promise<AdminResult> {
  if (staffId === actorId) return { ok: false, code: "self_lockout" };
  const staff = await loadStaff(restaurantId, staffId);
  if (!staff) return { ok: false, code: "not_found" };
  if (await isLastActiveAdmin(restaurantId, staff)) return { ok: false, code: "last_admin" };
  const result = await deactivateStaff(restaurantId, staffId);
  return result.ok ? result : { ok: false, code: "not_found" };
}

/**
 * Reactivation always sets a new PIN: stored hashes are salted, so the old PIN
 * cannot be checked against the PINs of the currently active staff.
 */
export async function reactivateStaffMember(restaurantId: string, staffId: string, pin: string): Promise<AdminResult> {
  const staff = await loadStaff(restaurantId, staffId);
  if (!staff) return { ok: false, code: "not_found" };
  const available = await checkPinAvailable(restaurantId, pin, { excludeStaffId: staffId });
  if (!available.ok) return { ok: false, code: PIN_CODES[available.code] };
  const { error } = await getAdminClient()
    .from("staff_users")
    .update({ pin_hash: await hashPin(pin), is_active: true })
    .eq("restaurant_id", restaurantId)
    .eq("id", staffId);
  if (error) throw new Error(`reactivateStaffMember failed: ${error.message}`);
  await revokeAllSessionsForStaff(restaurantId, staffId);
  return { ok: true };
}
