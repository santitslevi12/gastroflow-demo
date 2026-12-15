import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { EventsView } from "@/components/admin/events-view";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getEventLog } from "@/lib/services/admin-events";
import { parseEventLogQuery } from "@/lib/validation/admin";

export default async function AdminEventsPage({ params, searchParams }: PageProps<"/r/[slug]/admin/events">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const query = parseEventLogQuery(await searchParams);
  const page = await getEventLog(identity.restaurant.id, query);
  return (
    <>
      <AdminPageHeader title={hu.admin.events.title} description={hu.admin.events.description} />
      <EventsView slug={identity.restaurant.slug} query={query} page={page} />
    </>
  );
}
