"use client";

import { QrCode } from "lucide-react";
import { cn } from "cn";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import { ALL_ZONES, elapsedMinutes, filterTablesByZone, splitMinutes, tableState } from "@/lib/waiter/board";
import type { WaiterTable, WaiterTableState } from "@/lib/waiter/types";

const t = hu.waiter;

const STATE_STYLE: Record<WaiterTableState, { tile: string; badge: string }> = {
  free: { tile: "border-border", badge: "text-success" },
  open: { tile: "border-foreground/40", badge: "bg-muted text-foreground" },
  paying: { tile: "border-foreground/40", badge: "bg-muted text-foreground" },
  ready: { tile: "border-success", badge: "bg-success-tint text-success" },
  pending: { tile: "border-warning", badge: "bg-warning-tint text-warning" },
  call: { tile: "border-danger", badge: "bg-danger-tint text-danger" },
};

export function durationLabel(since: string, serverNow: number): string {
  const { hours, minutes } = splitMinutes(elapsedMinutes(since, serverNow));
  return t.grid.duration(hours, minutes);
}

export function TableGrid({
  tables,
  zones,
  zone,
  onZone,
  selectedTableId,
  serverNow,
  onTable,
}: {
  tables: WaiterTable[];
  zones: string[];
  zone: string;
  onZone: (zone: string) => void;
  selectedTableId: string | null;
  serverNow: number;
  onTable: (table: WaiterTable) => void;
}) {
  const visible = filterTablesByZone(tables, zones.includes(zone) ? zone : ALL_ZONES);
  const zoneOptions = [{ value: ALL_ZONES, label: t.zones.all }, ...zones.map((value) => ({ value, label: value }))];

  return (
    <div className="flex flex-col gap-3">
      {zones.length > 0 && (
        <div role="radiogroup" aria-label={t.zones.label} className="flex flex-wrap gap-2">
          {zoneOptions.map((option) => {
            const active = option.value === zone || (option.value === ALL_ZONES && !zones.includes(zone));
            return (
              <button
                key={option.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => onZone(option.value)}
                className={cn(
                  "h-10 rounded-md border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                  active ? "border-primary bg-primary text-primary-foreground" : "border-border bg-surface hover:bg-muted",
                )}
              >
                {option.label}
              </button>
            );
          })}
        </div>
      )}

      {tables.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t.grid.noTables}</p>
      ) : visible.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t.grid.empty}</p>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
          {visible.map((table) => {
            const state = tableState(table.session);
            const style = STATE_STYLE[state];
            const session = table.session;
            return (
              <li key={table.id}>
                <button
                  type="button"
                  onClick={() => onTable(table)}
                  aria-current={table.id === selectedTableId ? "true" : undefined}
                  className={cn(
                    "flex min-h-24 w-full flex-col gap-1 rounded-md border bg-surface p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                    style.tile,
                    table.id === selectedTableId && "ring-2 ring-primary",
                  )}
                >
                  <span className="flex items-start justify-between gap-2">
                    <span className="font-semibold">{table.label}</span>
                    {session?.qrOrderingEnabled && (
                      <QrCode strokeWidth={1.5} className="size-4 shrink-0 text-muted-foreground" aria-label={t.grid.qrOut} />
                    )}
                  </span>
                  <span className={cn("w-fit rounded-md px-1.5 py-0.5 text-xs font-medium", style.badge)}>
                    {t.state[state]}
                  </span>
                  {session ? (
                    <span className="mt-auto flex items-baseline justify-between gap-2 text-sm">
                      <span className="tabular-nums">
                        <span className="sr-only">{t.grid.total}: </span>
                        {formatHuf(session.totalHuf)}
                      </span>
                      <span className="font-mono text-xs text-muted-foreground tabular-nums">
                        <span className="sr-only">{t.grid.elapsed}: </span>
                        {serverNow === 0 ? null : durationLabel(session.openedAt, serverNow)}
                      </span>
                    </span>
                  ) : (
                    <span className="mt-auto text-xs text-muted-foreground tabular-nums">{t.grid.capacity(table.capacity)}</span>
                  )}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
