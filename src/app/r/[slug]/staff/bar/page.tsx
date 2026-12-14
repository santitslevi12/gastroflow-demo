import type { Metadata } from "next";
import { StaffShell } from "@/components/staff/staff-shell";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

export const metadata: Metadata = {
  title: `${hu.roles.bar} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

export default async function BarPage({ params }: PageProps<"/r/[slug]/staff/bar">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.bar });
  return <StaffShell identity={identity} surface="bar" />;
}
