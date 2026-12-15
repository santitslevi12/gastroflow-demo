import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin.overview;

export default async function AdminOverviewPage({ params }: PageProps<"/r/[slug]/admin">) {
  const { slug } = await params;
  await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  return (
    <>
      <AdminPageHeader title={t.title} />
      <p className="text-sm text-muted-foreground">{t.placeholder}</p>
    </>
  );
}
