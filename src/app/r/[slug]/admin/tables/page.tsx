import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { TablesEditor } from "@/components/admin/tables-editor";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { getPublicEnv } from "@/lib/env";
import { hu } from "@/lib/i18n/hu";
import { getAdminTables } from "@/lib/services/admin-tables";

export default async function AdminTablesPage({ params }: PageProps<"/r/[slug]/admin/tables">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const tables = await getAdminTables(identity.restaurant.id);
  return (
    <>
      <AdminPageHeader title={hu.admin.tables.title} description={hu.admin.tables.description} />
      <TablesEditor
        slug={identity.restaurant.slug}
        tables={tables}
        appUrl={getPublicEnv().NEXT_PUBLIC_APP_URL}
        restaurantName={identity.restaurant.name}
      />
    </>
  );
}
