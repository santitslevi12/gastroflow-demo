import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { StaffEditor } from "@/components/admin/staff-editor";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getAdminStaff } from "@/lib/services/admin-staff";

export default async function AdminStaffPage({ params }: PageProps<"/r/[slug]/admin/staff">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const staff = await getAdminStaff(identity.restaurant.id, identity.staffId);
  return (
    <>
      <AdminPageHeader title={hu.admin.staff.title} description={hu.admin.staff.description} />
      <StaffEditor slug={identity.restaurant.slug} staff={staff} />
    </>
  );
}
