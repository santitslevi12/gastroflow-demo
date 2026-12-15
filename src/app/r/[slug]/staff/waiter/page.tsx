import type { Metadata } from "next";
import { WaiterPage as WaiterSurface } from "@/components/waiter/waiter-page";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

export const metadata: Metadata = {
  title: `${hu.roles.waiter} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

export default async function WaiterPage({ params }: PageProps<"/r/[slug]/staff/waiter">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.waiter });
  return <WaiterSurface identity={identity} />;
}
