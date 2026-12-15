import type { Metadata } from "next";
import { LogOut } from "lucide-react";
import Link from "next/link";
import { AdminMobileNav, AdminSidebar } from "@/components/admin/admin-nav";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { staffLogoutAction } from "@/lib/actions/staff-auth";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";

export const metadata: Metadata = {
  title: `${hu.roles.admin} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

/**
 * Admin frame (Utilitarian, CLAUDE.md §8): sidebar ≥ 1280 px, sheet below.
 * Every page still runs its own `requireStaff` (layouts do not re-run on
 * client navigation), and every action re-checks the session.
 */
export default async function AdminLayout({ params, children }: LayoutProps<"/r/[slug]/admin">) {
  const { slug } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.admin });
  const restaurant = identity.restaurant;
  const logout = staffLogoutAction.bind(null, restaurant.slug);

  return (
    <div className="surface-staff flex min-h-screen flex-1 bg-background text-foreground print:block print:min-h-0 print:bg-white">
      <div className="contents print:hidden">
        <AdminSidebar slug={restaurant.slug} restaurantName={restaurant.name} />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-2.5 print:hidden">
          <div className="flex min-w-0 items-center gap-3">
            <AdminMobileNav slug={restaurant.slug} restaurantName={restaurant.name} />
            <p className="truncate text-sm font-semibold xl:hidden">{restaurant.name}</p>
            <nav aria-label={hu.admin.nav.surfaces} className="hidden gap-1 text-sm md:flex">
              {(["waiter", "kitchen", "bar"] as const).map((surface) => (
                <Link
                  key={surface}
                  href={`/r/${restaurant.slug}/staff/${surface}`}
                  className="rounded-md px-3 py-2 text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {hu.roles[surface]}
                </Link>
              ))}
            </nav>
          </div>
          <div className="flex items-center gap-3">
            <p className="text-right text-sm">
              <span className="block font-medium">{identity.name}</span>
              <span className="block text-muted-foreground">{hu.roles.admin}</span>
            </p>
            <form action={logout}>
              <Button type="submit" variant="outline" className="h-10 px-3">
                <LogOut strokeWidth={1.5} aria-hidden />
                {hu.staffShell.logout}
              </Button>
            </form>
          </div>
        </header>
        <main className="flex flex-1 flex-col gap-4 p-4 lg:p-6 print:block print:p-0">{children}</main>
      </div>
      <Toaster position="top-center" />
    </div>
  );
}
