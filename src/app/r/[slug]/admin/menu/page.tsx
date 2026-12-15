import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { MenuEditor } from "@/components/admin/menu-editor";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getAdminMenu } from "@/lib/services/admin-menu";

export default async function AdminMenuPage({ params }: PageProps<"/r/[slug]/admin/menu">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const categories = await getAdminMenu(identity.restaurant.id);
  return (
    <>
      <AdminPageHeader title={hu.admin.menu.title} description={hu.admin.menu.description} />
      <MenuEditor slug={identity.restaurant.slug} categories={categories} />
    </>
  );
}
