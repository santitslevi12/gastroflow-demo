import "server-only";

import { NextResponse } from "next/server";
import { readStaffToken } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { authenticateStaff } from "@/lib/auth/session";
import { getWaiterSnapshot } from "@/lib/services/waiter";
import { liveSessionParamSchema } from "@/lib/validation/waiter";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/**
 * Waiter live refetch endpoint (CLAUDE.md §3.3): board snapshot plus, with
 * `?session=<uuid>`, the open table workspace. Read-only and idempotent. 401
 * without a valid session for this slug, 403 on a role mismatch, 404 for an
 * unknown restaurant, 400 for a malformed session id; errors carry no detail.
 */
export async function waiterLiveResponse(slug: string, sessionParam: string | null): Promise<NextResponse> {
  try {
    const auth = await authenticateStaff({ slug, token: await readStaffToken(), roles: SURFACE_ROLES.waiter });
    if (!auth.ok) {
      const status = auth.reason === "restaurant_not_found" ? 404 : auth.reason === "role_forbidden" ? 403 : 401;
      return NextResponse.json({ error: status === 404 ? "not_found" : "unauthorized" }, { status, headers: NO_STORE });
    }
    const session = liveSessionParamSchema.safeParse(sessionParam);
    if (!session.success) return NextResponse.json({ error: "invalid_input" }, { status: 400, headers: NO_STORE });
    return NextResponse.json(await getWaiterSnapshot(auth.identity.restaurant.id, session.data), { headers: NO_STORE });
  } catch (error) {
    console.error("waiter live endpoint failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "unexpected" }, { status: 500, headers: NO_STORE });
  }
}
