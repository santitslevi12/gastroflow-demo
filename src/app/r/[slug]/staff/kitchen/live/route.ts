import { kdsLiveResponse } from "@/lib/kds/live-response";

/** Kitchen KDS snapshot for live refetch (no-store, staff session required). */
export async function GET(_request: Request, context: RouteContext<"/r/[slug]/staff/kitchen/live">) {
  const { slug } = await context.params;
  return kdsLiveResponse(slug, "kitchen");
}
