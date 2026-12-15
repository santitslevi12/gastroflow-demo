import "server-only";

import type { z } from "zod";
import { requireStaffForAction, StaffAuthError } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import type { AdminFailure } from "@/lib/admin/types";
import type { WaiterFailure } from "@/lib/waiter/types";

export type StaffActor = { restaurantId: string; staffId: string };

/**
 * Shared Server Action wrapper for the waiter surface (waiter or admin):
 * verifies the `gf_staff` session for the URL slug, parses the input with a
 * strict Zod schema, and hands the session's restaurant and staff id to `run`.
 */
export async function withWaiterActor<S extends z.ZodType, R>(
  slug: unknown,
  schema: S,
  input: unknown,
  run: (actor: StaffActor, data: z.infer<S>) => Promise<R>,
): Promise<R | WaiterFailure> {
  if (typeof slug !== "string") return { ok: false, code: "invalid_input" };
  let identity: StaffIdentity;
  try {
    identity = await requireStaffForAction({ slug, roles: SURFACE_ROLES.waiter });
  } catch (error) {
    if (error instanceof StaffAuthError) return { ok: false, code: error.status === 401 ? "unauthorized" : "forbidden" };
    throw error;
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return run({ restaurantId: identity.restaurant.id, staffId: identity.staffId }, parsed.data);
}

/**
 * Same contract for the admin surface (admin role only). Unknown keys in the
 * input — `restaurantId`, `is_demo`, … — fail the strict schema.
 */
export async function withAdminActor<S extends z.ZodType, R>(
  slug: unknown,
  schema: S,
  input: unknown,
  run: (actor: StaffActor, data: z.infer<S>) => Promise<R>,
): Promise<R | AdminFailure> {
  if (typeof slug !== "string") return { ok: false, code: "invalid_input" };
  let identity: StaffIdentity;
  try {
    identity = await requireStaffForAction({ slug, roles: SURFACE_ROLES.admin });
  } catch (error) {
    if (error instanceof StaffAuthError) return { ok: false, code: error.status === 401 ? "unauthorized" : "forbidden" };
    throw error;
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return run({ restaurantId: identity.restaurant.id, staffId: identity.staffId }, parsed.data);
}
