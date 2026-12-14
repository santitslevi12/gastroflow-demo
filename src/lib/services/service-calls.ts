import "server-only";

import { emitSync } from "@/lib/realtime/emit";
import { sessionTopic, staffTopic } from "@/lib/realtime/topics";
import type { GuestAuth, GuestTableContext } from "@/lib/services/guest-access";
import { getAdminClient } from "@/lib/supabase/admin";
import { serviceCallReasonSchema, SERVICE_CALL_REASONS, type ServiceCallReason } from "@/lib/validation/guest";

/**
 * Guest service calls (CLAUDE.md §3.5, §3.7): "Pincért kérek", "Evőeszközt /
 * szalvétát kérek", "Kérem a számlát". One open call per reason per session,
 * enforced by the partial unique index; a repeat is reported as already open.
 * Requires a joined guest (open or paying session with QR ordering on).
 */

const UNIQUE_VIOLATION = "23505";

export type ServiceCallResult =
  | { ok: true; alreadyOpen: boolean }
  | { ok: false; code: "no_access" | "invalid_reason" };

export async function createGuestServiceCall(input: {
  ctx: GuestTableContext;
  auth: GuestAuth;
  reason: unknown;
}): Promise<ServiceCallResult> {
  const reason = serviceCallReasonSchema.safeParse(input.reason);
  if (!reason.success) return { ok: false, code: "invalid_reason" };
  const { auth, ctx } = input;
  if (auth.kind !== "joined") return { ok: false, code: "no_access" };

  const { error } = await getAdminClient().from("service_calls").insert({
    restaurant_id: ctx.restaurant.id,
    table_id: ctx.table.id,
    table_session_id: auth.tableSessionId,
    reason: reason.data,
  });
  if (error) {
    if (error.code === UNIQUE_VIOLATION) return { ok: true, alreadyOpen: true };
    throw new Error(`createGuestServiceCall failed: ${error.message}`);
  }

  await emitSync([staffTopic(ctx.restaurant.id), sessionTopic(ctx.restaurant.id, auth.tableSessionId)]);
  return { ok: true, alreadyOpen: false };
}

export async function getOpenServiceCalls(restaurantId: string, tableSessionId: string): Promise<ServiceCallReason[]> {
  const { data, error } = await getAdminClient()
    .from("service_calls")
    .select("reason")
    .eq("restaurant_id", restaurantId)
    .eq("table_session_id", tableSessionId)
    .eq("status", "open");
  if (error) throw new Error(`getOpenServiceCalls failed: ${error.message}`);
  const open = new Set(((data ?? []) as { reason: ServiceCallReason }[]).map((row) => row.reason));
  return SERVICE_CALL_REASONS.filter((reason) => open.has(reason));
}
