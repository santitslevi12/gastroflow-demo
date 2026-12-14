import type { Metadata } from "next";
import { KdsPage } from "@/components/kds/kds-page";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

export const metadata: Metadata = {
  title: `${hu.kds.title.kitchen} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

export default async function KitchenPage({ params }: PageProps<"/r/[slug]/staff/kitchen">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.kitchen });
  return <KdsPage identity={identity} station="kitchen" />;
}
