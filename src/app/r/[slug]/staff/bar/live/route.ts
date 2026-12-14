import { kdsLiveResponse } from "@/lib/kds/live-response";

/** Bar KDS snapshot for live refetch (no-store, staff session required). */
export async function GET(_request: Request, context: RouteContext<"/r/[slug]/staff/bar/live">) {
  const { slug } = await context.params;
  return kdsLiveResponse(slug, "bar");
}
