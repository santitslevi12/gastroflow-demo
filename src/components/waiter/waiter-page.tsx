import { StaffShell } from "@/components/staff/staff-shell";
import { WaiterApp } from "@/components/waiter/waiter-app";
import { staffLoginPath } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import { menuTopic, staffTopic } from "@/lib/realtime/topics";
import { getGuestMenu } from "@/lib/services/menu";
import { getPopularItemIds, getWaiterSnapshot } from "@/lib/services/waiter";

/**
 * Server frame for the waiter POS (Utilitarian, CLAUDE.md §8). The caller has
 * already run `requireStaff` with the waiter surface roles.
 */
export async function WaiterPage({ identity }: { identity: StaffIdentity }) {
  const restaurant = identity.restaurant;
  const [snapshot, menu, popularItemIds] = await Promise.all([
    getWaiterSnapshot(restaurant.id, null),
    getGuestMenu(restaurant.id),
    getPopularItemIds(restaurant.id),
  ]);
  return (
    <StaffShell identity={identity} surface="waiter">
      <WaiterApp
        slug={restaurant.slug}
        loginHref={staffLoginPath(restaurant.slug)}
        topics={[staffTopic(restaurant.id), menuTopic(restaurant.id)]}
        initial={snapshot}
        menu={menu}
        popularItemIds={popularItemIds}
      />
    </StaffShell>
  );
}
