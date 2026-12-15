"use client";

import { CalendarClock, LayoutDashboard, Menu, QrCode, Settings, UsersRound, UtensilsCrossed } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin.nav;

const SECTIONS = [
  { path: "", label: t.overview, icon: LayoutDashboard },
  { path: "/menu", label: t.menu, icon: UtensilsCrossed },
  { path: "/tables", label: t.tables, icon: QrCode },
  { path: "/staff", label: t.staff, icon: UsersRound },
  { path: "/settings", label: t.settings, icon: Settings },
  { path: "/events", label: t.events, icon: CalendarClock },
] as const;

function NavLinks({ slug, onNavigate }: { slug: string; onNavigate?: () => void }) {
  const pathname = usePathname();
  const base = `/r/${slug}/admin`;
  return (
    <ul className="grid gap-0.5">
      {SECTIONS.map(({ path, label, icon: Icon }) => {
        const href = `${base}${path}`;
        const current = path === "" ? pathname === base : pathname === href || pathname.startsWith(`${href}/`);
        return (
          <li key={path}>
            <Link
              href={href}
              onClick={onNavigate}
              aria-current={current ? "page" : undefined}
              className={cn(
                "flex min-h-10 items-center gap-2.5 rounded-md px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                current ? "bg-muted font-semibold text-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              <Icon strokeWidth={1.5} className="size-4 shrink-0" aria-hidden />
              {label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** Left sidebar on desktop (≥ 1280 px). */
export function AdminSidebar({ slug, restaurantName }: { slug: string; restaurantName: string }) {
  return (
    <aside className="hidden w-60 shrink-0 border-r border-border bg-surface xl:block">
      <nav aria-label={t.label} className="sticky top-0 grid gap-4 p-3">
        <p className="truncate px-3 pt-2 text-sm font-semibold">{restaurantName}</p>
        <NavLinks slug={slug} />
      </nav>
    </aside>
  );
}

/** Menu button + sheet for tablet/phone widths. */
export function AdminMobileNav({ slug, restaurantName }: { slug: string; restaurantName: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" size="icon-lg" className="xl:hidden" aria-label={t.open} onClick={() => setOpen(true)}>
        <Menu strokeWidth={1.5} aria-hidden />
      </Button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="surface-staff w-72 bg-surface p-3">
          <SheetHeader className="px-3">
            <SheetTitle className="truncate">{restaurantName}</SheetTitle>
          </SheetHeader>
          <nav aria-label={t.label}>
            <NavLinks slug={slug} onNavigate={() => setOpen(false)} />
          </nav>
        </SheetContent>
      </Sheet>
    </>
  );
}
