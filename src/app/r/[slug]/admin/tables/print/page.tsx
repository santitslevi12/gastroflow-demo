import Link from "next/link";
import { AdminPageHeader } from "@/components/admin/admin-page-header";
import { PrintCards } from "@/components/admin/print-cards";
import { tableLabel } from "@/lib/admin/table-label";
import { guestTableUrl } from "@/lib/admin/qr-card";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { getPublicEnv } from "@/lib/env";
import { hu } from "@/lib/i18n/hu";
import { getAdminTables } from "@/lib/services/admin-tables";

const t = hu.admin.print;

export default async function AdminTablesPrintPage({ params, searchParams }: PageProps<"/r/[slug]/admin/tables/print">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const { t: selected } = await searchParams;
  const active = (await getAdminTables(identity.restaurant.id)).filter((table) => table.isActive);
  // Selection by table id (?t=…&t=…); unknown ids are ignored, none → all active tables.
  const wanted = new Set(Array.isArray(selected) ? selected : selected ? [selected] : []);
  const chosen = wanted.size > 0 ? active.filter((table) => wanted.has(table.id)) : active;
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL;
  const slugValue = identity.restaurant.slug;

  return (
    <>
      <div className="print:hidden">
        <AdminPageHeader title={t.title} description={t.description} />
      </div>
      <form method="get" className="grid gap-3 border-b border-border pb-4 print:hidden">
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium">{t.select}</legend>
          <div className="flex flex-wrap gap-x-4 gap-y-2">
            {active.map((table) => (
              <label key={table.id} className="flex min-h-10 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  name="t"
                  value={table.id}
                  defaultChecked={chosen.some((item) => item.id === table.id)}
                  className="size-4 accent-primary"
                />
                <span className="tabular-nums">{tableLabel(table)}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="flex flex-wrap items-center gap-4">
          <button
            type="submit"
            className="h-10 rounded-md border border-border bg-surface px-4 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          >
            {t.preview}
          </button>
          <Link href={`/r/${slugValue}/admin/tables/print`} className="text-sm underline underline-offset-4">
            {t.selectAll}
          </Link>
          <Link href={`/r/${slugValue}/admin/tables`} className="text-sm underline underline-offset-4">
            {t.back}
          </Link>
        </div>
      </form>
      {chosen.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <PrintCards
          restaurantName={identity.restaurant.name}
          cards={chosen.map((table) => ({
            id: table.id,
            label: tableLabel(table),
            url: guestTableUrl(appUrl, slugValue, table.qrToken),
          }))}
        />
      )}
    </>
  );
}
