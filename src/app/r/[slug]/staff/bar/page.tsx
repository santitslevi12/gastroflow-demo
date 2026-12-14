import type { Metadata } from "next";
import { KdsPage } from "@/components/kds/kds-page";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

export const metadata: Metadata = {
  title: `${hu.kds.title.bar} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

export default async function BarPage({ params }: PageProps<"/r/[slug]/staff/bar">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.bar });
  return <KdsPage identity={identity} station="bar" />;
}
