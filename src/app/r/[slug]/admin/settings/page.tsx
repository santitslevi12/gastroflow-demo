import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { SettingsForm } from "@/components/admin/settings-form";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getAdminSettings } from "@/lib/services/admin-settings";

export default async function AdminSettingsPage({ params }: PageProps<"/r/[slug]/admin/settings">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const settings = await getAdminSettings(identity.restaurant.id);
  return (
    <>
      <AdminPageHeader title={hu.admin.settings.title} />
      <SettingsForm slug={identity.restaurant.slug} settings={settings} />
    </>
  );
}
