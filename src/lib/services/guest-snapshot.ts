import "server-only";

import type { GuestSnapshot } from "@/lib/guest/types";
import { menuTopic, sessionTopic } from "@/lib/realtime/topics";
import { toGuestAccess, type GuestAuth, type GuestTableContext } from "@/lib/services/guest-access";
import { getMenuAvailability } from "@/lib/services/menu";
import { getTableOrdersView } from "@/lib/services/orders";
import { getOpenServiceCalls } from "@/lib/services/service-calls";

/**
 * Everything the guest UI refetches on a ping or poll (CLAUDE.md §3.3): cheap
 * and idempotent. Table orders, open calls and the session topic are included
 * only for a joined guest of the table's current session.
 */
export async function getGuestSnapshot(ctx: GuestTableContext, auth: GuestAuth): Promise<GuestSnapshot> {
  const joined = auth.kind === "joined" ? auth : null;
  const [availability, table, openCalls] = await Promise.all([
    getMenuAvailability(ctx.restaurant.id),
    joined
      ? getTableOrdersView(ctx.restaurant.id, joined.tableSessionId, ctx.restaurant.serviceFeeBasisPoints)
      : Promise.resolve(null),
    joined ? getOpenServiceCalls(ctx.restaurant.id, joined.tableSessionId) : Promise.resolve([]),
  ]);
  return {
    access: toGuestAccess(auth),
    topics: {
      menu: menuTopic(ctx.restaurant.id),
      session: joined ? sessionTopic(ctx.restaurant.id, joined.tableSessionId) : null,
    },
    availability,
    table,
    openCalls,
  };
}
