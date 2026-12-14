import type { Metadata } from "next";
import { StaffShell } from "@/components/staff/staff-shell";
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
  return <StaffShell identity={identity} surface="waiter" />;
}
