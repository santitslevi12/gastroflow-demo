import { NextResponse } from "next/server";
import { readGuestToken } from "@/lib/auth/guest-cookie";
import { getGuestSnapshot } from "@/lib/services/guest-snapshot";
import { loadGuestTableContext, resolveGuestAuth } from "@/lib/services/guest-access";

/**
 * Guest live refetch endpoint (CLAUDE.md §3.3): what a ping or poll reloads.
 * Read-only and idempotent; table orders only with a valid gf_guest for the
 * table's current session. Unknown slug/token → 404 with no detail.
 */
export async function GET(_request: Request, context: RouteContext<"/r/[slug]/t/[qrToken]/live">) {
  const { slug, qrToken } = await context.params;
  const noStore = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
  try {
    const ctx = await loadGuestTableContext(slug, qrToken);
    if (!ctx) return NextResponse.json({ error: "not_found" }, { status: 404, headers: noStore });
    const auth = await resolveGuestAuth(ctx, await readGuestToken());
    return NextResponse.json(await getGuestSnapshot(ctx, auth), { headers: noStore });
  } catch (error) {
    console.error("guest live endpoint failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "unexpected" }, { status: 500, headers: noStore });
  }
}
