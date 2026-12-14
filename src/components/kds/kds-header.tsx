"use client";

import { cn } from "cn";
import { Bell, BellRing, Columns3, LayoutGrid, LogOut, MonitorSmartphone, PackageX, Settings } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { LiveStatus } from "@/components/ui/live-status";
import { hu } from "@/lib/i18n/hu";
import { formatClock } from "@/lib/kds/timing";
import type { KdsStation } from "@/lib/kds/types";
import type { ChimeState } from "@/lib/kds/use-chime";
import type { WakeLockState } from "@/lib/kds/use-wake-lock";
import type { KdsView } from "@/lib/kds/view-pref";
import type { RealtimeStatus } from "@/lib/supabase/realtime-client";

export function KdsHeader({
  station,
  restaurantName,
  staffName,
  adminHref,
  ticketCount,
  now,
  liveStatus,
  view,
  onViewChange,
  chime,
  onToggleChime,
  wakeLock,
  onToggleWakeLock,
  onOpenSoldOut,
  logoutAction,
}: {
  station: KdsStation;
  restaurantName: string;
  staffName: string;
  adminHref: string | null;
  ticketCount: number;
  now: number;
  liveStatus: RealtimeStatus;
  view: KdsView;
  onViewChange: (view: KdsView) => void;
  chime: ChimeState;
  onToggleChime: () => void;
  wakeLock: WakeLockState;
  onToggleWakeLock: () => void;
  onOpenSoldOut: () => void;
  logoutAction: () => Promise<void>;
}) {
  const notice =
    chime === "unsupported"
      ? hu.kds.sound.unsupported
      : wakeLock === "unsupported"
        ? hu.kds.wakeLock.unsupported
        : wakeLock === "failed"
          ? hu.kds.wakeLock.failed
          : null;

  return (
    <header className="border-b border-border bg-surface">
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
        <div className="min-w-0">
          <h1 className="text-xl font-semibold">{hu.kds.title[station]}</h1>
          <p className="truncate text-sm text-muted-foreground">
            {restaurantName} · {staffName}
          </p>
        </div>
        <p className="text-lg font-medium tabular-nums">{hu.kds.activeTickets(ticketCount)}</p>
        <LiveStatus status={liveStatus} labels={hu.kds.live} className="text-sm" />
        <div className="ml-auto flex items-center gap-3">
          <time
            aria-label={hu.kds.clockLabel}
            className="font-mono text-2xl font-semibold tabular-nums"
            suppressHydrationWarning
          >
            {now === 0 ? "--:--:--" : formatClock(now)}
          </time>
          {adminHref ? (
            <Button asChild variant="outline" className="h-12 px-4 text-base">
              <Link href={adminHref}>
                <Settings strokeWidth={1.5} aria-hidden />
                {hu.kds.adminLink}
              </Link>
            </Button>
          ) : null}
          <form action={logoutAction}>
            <Button type="submit" variant="outline" className="h-12 px-4 text-base">
              <LogOut strokeWidth={1.5} aria-hidden />
              {hu.kds.logout}
            </Button>
          </form>
        </div>
      </div>

      <div role="toolbar" aria-label={hu.kds.toolbar} className="flex flex-wrap items-center gap-2 px-4 pb-3">
        <div role="group" aria-label={hu.kds.view.label} className="flex rounded-md border border-border p-0.5">
          {(
            [
              ["columns", hu.kds.view.columns, Columns3],
              ["orders", hu.kds.view.orders, LayoutGrid],
            ] as const
          ).map(([value, label, Icon]) => (
            <Button
              key={value}
              variant="ghost"
              aria-pressed={view === value}
              className={cn("h-11 px-4 text-base", view === value && "bg-muted font-semibold")}
              onClick={() => onViewChange(value)}
            >
              <Icon strokeWidth={1.5} aria-hidden />
              {label}
            </Button>
          ))}
        </div>
        <Button variant="outline" className="h-12 px-4 text-base" onClick={onOpenSoldOut}>
          <PackageX strokeWidth={1.5} aria-hidden />
          {hu.kds.soldOut.open}
        </Button>
        <Button
          variant="outline"
          aria-pressed={chime === "on"}
          className={cn("h-12 px-4 text-base", chime === "on" && "border-success text-success")}
          onClick={onToggleChime}
        >
          {chime === "on" ? <BellRing strokeWidth={1.5} aria-hidden /> : <Bell strokeWidth={1.5} aria-hidden />}
          {chime === "on" ? hu.kds.sound.enabled : hu.kds.sound.enable}
        </Button>
        <Button
          variant="outline"
          aria-pressed={wakeLock === "on"}
          className={cn("h-12 px-4 text-base", wakeLock === "on" && "border-success text-success")}
          onClick={onToggleWakeLock}
        >
          <MonitorSmartphone strokeWidth={1.5} aria-hidden />
          {wakeLock === "on" ? hu.kds.wakeLock.enabled : hu.kds.wakeLock.enable}
        </Button>
        {notice ? (
          <p role="status" className="text-sm text-warning">
            {notice}
          </p>
        ) : null}
      </div>
    </header>
  );
}
