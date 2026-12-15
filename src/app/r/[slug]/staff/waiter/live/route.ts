import { waiterLiveResponse } from "@/lib/waiter/live-response";

/** Waiter board snapshot (+ optional table workspace) for live refetch (no-store, staff session required). */
export async function GET(request: Request, context: RouteContext<"/r/[slug]/staff/waiter/live">) {
  const { slug } = await context.params;
  const session = new URL(request.url).searchParams.get("session");
  return waiterLiveResponse(slug, session && session.length > 0 ? session : null);
}
