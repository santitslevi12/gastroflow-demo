import "server-only";

import { NextResponse } from "next/server";
import { readStaffToken } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { authenticateStaff } from "@/lib/auth/session";
import type { KdsStation } from "@/lib/kds/types";
import { getKdsBoard } from "@/lib/services/kds";

const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

/**
 * KDS live refetch endpoint (CLAUDE.md §3.3): what a ping or poll reloads.
 * Read-only and idempotent. 401 without a valid session for this slug, 403 on
 * a role mismatch, 404 for an unknown restaurant; errors carry no detail.
 */
export async function kdsLiveResponse(slug: string, station: KdsStation): Promise<NextResponse> {
  try {
    const auth = await authenticateStaff({ slug, token: await readStaffToken(), roles: SURFACE_ROLES[station] });
    if (!auth.ok) {
      const status = auth.reason === "restaurant_not_found" ? 404 : auth.reason === "role_forbidden" ? 403 : 401;
      return NextResponse.json({ error: status === 404 ? "not_found" : "unauthorized" }, { status, headers: NO_STORE });
    }
    return NextResponse.json(await getKdsBoard(auth.identity.restaurant.id, station), { headers: NO_STORE });
  } catch (error) {
    console.error("kds live endpoint failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "unexpected" }, { status: 500, headers: NO_STORE });
  }
}
