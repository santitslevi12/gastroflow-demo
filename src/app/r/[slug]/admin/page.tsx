import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { OverviewView } from "@/components/admin/overview-view";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getAdminOverview, isRangeKind } from "@/lib/services/admin-overview";

const t = hu.admin.overview;

export default async function AdminOverviewPage({ params, searchParams }: PageProps<"/r/[slug]/admin">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const { range } = await searchParams;
  const kind = isRangeKind(range) ? range : "today";
  const overview = await getAdminOverview(identity.restaurant.id, kind);
  return (
    <>
      <AdminPageHeader title={t.title} description={t.description} />
      <OverviewView slug={identity.restaurant.slug} overview={overview} />
    </>
  );
}
