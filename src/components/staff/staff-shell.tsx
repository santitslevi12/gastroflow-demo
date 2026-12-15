import { LogOut } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { staffLogoutAction } from "@/lib/actions/staff-auth";
import type { StaffSurface } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import { hu } from "@/lib/i18n/hu";

/**
 * Shared frame for protected staff surfaces: restaurant, staff name, role and
 * "Kijelentkezés". Kitchen/bar use the dark KDS surface, the rest the
 * utilitarian staff surface (CLAUDE.md §8).
 */
export function StaffShell({
  identity,
  surface,
  children,
}: {
  identity: StaffIdentity;
  surface: StaffSurface;
  children?: ReactNode;
}) {
  const isKds = surface === "kitchen" || surface === "bar";
  const slug = identity.restaurant.slug;
  const logout = staffLogoutAction.bind(null, slug);

  return (
    <div className={cn(isKds ? "surface-kds" : "surface-staff", "flex flex-1 flex-col bg-background text-foreground")}>
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-surface px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-base font-semibold">{identity.restaurant.name}</p>
          <p className="text-sm text-muted-foreground">{hu.roles[surface]}</p>
        </div>
        <div className="flex items-center gap-3">
          <dl className="text-right text-sm">
            <dt className="sr-only">{hu.staffShell.signedInAs}</dt>
            <dd className="font-medium">{identity.name}</dd>
            <dt className="sr-only">{hu.staffShell.role}</dt>
            <dd className="text-muted-foreground">{hu.roles[identity.role]}</dd>
          </dl>
          <form action={logout}>
            <Button type="submit" variant="outline" className={cn(isKds ? "h-12 px-4" : "h-11 px-3")}>
              <LogOut strokeWidth={1.5} aria-hidden />
              {hu.staffShell.logout}
            </Button>
          </form>
        </div>
      </header>

      {identity.role === "admin" ? (
        <nav aria-label={hu.staffShell.surfaces} className="flex gap-1 border-b border-border bg-surface px-4 py-2 text-sm">
          {(["admin", "waiter", "kitchen", "bar"] as const).map((target) => (
            <Link
              key={target}
              href={target === "admin" ? `/r/${slug}/admin` : `/r/${slug}/staff/${target}`}
              aria-current={target === surface ? "page" : undefined}
              className={cn(
                "inline-flex min-h-11 items-center rounded-md px-3 outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                target === surface ? "bg-muted font-medium" : "text-muted-foreground hover:bg-muted",
              )}
            >
              {hu.roles[target]}
            </Link>
          ))}
        </nav>
      ) : null}

      <main className="flex flex-1 flex-col p-4">
        {children ?? <p className="text-sm text-muted-foreground">{hu.staffShell.placeholder[surface]}</p>}
      </main>
    </div>
  );
}
