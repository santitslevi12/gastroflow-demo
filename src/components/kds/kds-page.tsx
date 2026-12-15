import { cookies } from "next/headers";
import { KdsBoard } from "@/components/kds/kds-board";
import { staffLogoutAction } from "@/lib/actions/staff-auth";
import { staffLoginPath } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import type { KdsStation } from "@/lib/kds/types";
import { kdsViewCookieName, kdsViewFromCookie } from "@/lib/kds/view-pref";
import { kdsTopic, menuTopic } from "@/lib/realtime/topics";
import { getKdsBoard } from "@/lib/services/kds";

/**
 * Server frame for the Kitchen / Bar KDS (Industrial Dark, CLAUDE.md §8). The
 * caller has already run `requireStaff` for this station's surface roles.
 */
export async function KdsPage({ identity, station }: { identity: StaffIdentity; station: KdsStation }) {
  const restaurant = identity.restaurant;
  const initial = await getKdsBoard(restaurant.id, station);
  const initialView = kdsViewFromCookie((await cookies()).get(kdsViewCookieName(station))?.value);
  return (
    <div className="surface-kds flex min-h-screen flex-1 flex-col bg-background text-foreground">
      <KdsBoard
        slug={restaurant.slug}
        station={station}
        restaurantName={restaurant.name}
        staffName={identity.name}
        adminHref={identity.role === "admin" ? `/r/${restaurant.slug}/admin` : null}
        loginHref={staffLoginPath(restaurant.slug)}
        kdsTopic={kdsTopic(restaurant.id, station)}
        menuTopic={menuTopic(restaurant.id)}
        initial={initial}
        initialView={initialView}
        logoutAction={staffLogoutAction.bind(null, restaurant.slug)}
      />
    </div>
  );
}
