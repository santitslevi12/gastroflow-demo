"use client";

import { BellRing, ChefHat, ClipboardCheck } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import type { NotificationCounts } from "@/lib/waiter/board";
import type { WaiterBoard, WaiterReadyNote } from "@/lib/waiter/types";

const t = hu.waiter;

function timeOf(iso: string): string {
  return new Intl.DateTimeFormat("hu-HU", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Budapest" }).format(
    new Date(iso),
  );
}

/** Counts strip; one tap opens the drawer. */
export function NotificationStrip({ counts, onOpen }: { counts: NotificationCounts; onOpen: () => void }) {
  const items = [
    { key: "calls", icon: BellRing, label: t.strip.calls(counts.calls), count: counts.calls, tone: "danger" },
    { key: "pending", icon: ClipboardCheck, label: t.strip.pending(counts.pending), count: counts.pending, tone: "warning" },
    { key: "ready", icon: ChefHat, label: t.strip.ready(counts.ready), count: counts.ready, tone: "success" },
  ] as const;
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t.strip.open}
      className="flex min-h-12 w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-md border border-border bg-surface px-3 py-2 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="font-medium">{t.strip.label}</span>
      {counts.total === 0 ? (
        <span className="text-muted-foreground">{t.strip.none}</span>
      ) : (
        items.map(({ key, icon: Icon, label, count, tone }) => (
          <span
            key={key}
            className={cn(
              "inline-flex items-center gap-1.5 tabular-nums",
              count === 0 && "text-muted-foreground",
              count > 0 && tone === "danger" && "font-medium text-danger",
              count > 0 && tone === "warning" && "font-medium text-warning",
              count > 0 && tone === "success" && "font-medium text-success",
            )}
          >
            <Icon strokeWidth={1.5} className="size-4" aria-hidden />
            {label}
          </span>
        ))
      )}
    </button>
  );
}

export function NotificationDrawer({
  open,
  onOpenChange,
  board,
  busy,
  onResolve,
  onApprove,
  onReject,
  onServed,
  onOpenTable,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  board: WaiterBoard;
  busy: boolean;
  onResolve: (serviceCallId: string) => void;
  onApprove: (orderId: string) => void;
  onReject: (orderId: string, ticketNo: number) => void;
  onServed: (note: WaiterReadyNote) => void;
  onOpenTable: (sessionId: string) => void;
}) {
  const empty = board.calls.length + board.pending.length + board.ready.length === 0;
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="surface-staff flex w-full flex-col gap-0 bg-surface p-0 sm:max-w-md">
        <SheetHeader className="border-b border-border px-4 py-4 pr-12">
          <SheetTitle>{t.drawer.title}</SheetTitle>
          <SheetDescription>{t.drawer.description}</SheetDescription>
        </SheetHeader>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {empty && <p className="px-4 py-6 text-sm text-muted-foreground">{t.drawer.empty}</p>}

          {board.calls.length > 0 && (
            <section aria-labelledby="drawer-calls" className="border-b border-border">
              <h3 id="drawer-calls" className="px-4 pt-4 pb-1 text-sm font-semibold text-danger">
                {t.drawer.calls}
              </h3>
              <ul>
                {board.calls.map((call) => (
                  <li key={call.id} className="flex items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
                    <button
                      type="button"
                      className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => onOpenTable(call.tableSessionId)}
                      aria-label={`${t.drawer.openTable}: ${call.tableLabel}`}
                    >
                      <span className="block font-medium">{call.tableLabel}</span>
                      <span className="block text-sm text-muted-foreground">
                        {t.drawer.callReasons[call.reason]} · <span className="tabular-nums">{timeOf(call.createdAt)}</span>
                      </span>
                    </button>
                    <Button
                      variant="outline"
                      className="h-11 border-danger px-4 text-danger"
                      disabled={busy}
                      onClick={() => onResolve(call.id)}
                    >
                      {t.drawer.resolve}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {board.pending.length > 0 && (
            <section aria-labelledby="drawer-pending" className="border-b border-border">
              <h3 id="drawer-pending" className="px-4 pt-4 pb-1 text-sm font-semibold text-warning">
                {t.drawer.pending}
              </h3>
              <ul>
                {board.pending.map((order) => (
                  <li key={order.orderId} className="border-t border-border px-4 py-3 first:border-t-0">
                    <button
                      type="button"
                      className="w-full rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => onOpenTable(order.tableSessionId)}
                      aria-label={`${t.drawer.openTable}: ${order.tableLabel}`}
                    >
                      <span className="flex items-baseline justify-between gap-3">
                        <span className="font-medium">
                          {order.tableLabel} <span className="font-mono tabular-nums">{t.workspace.ticket(order.ticketNo)}</span>
                        </span>
                        <span className="text-sm text-muted-foreground tabular-nums">{timeOf(order.createdAt)}</span>
                      </span>
                      <span className="mt-1 block text-sm text-muted-foreground">
                        {order.lines.map((line, index) => (
                          <span key={index} className="block">
                            <span className="tabular-nums">{line.quantity} ×</span> {line.nameHu}
                          </span>
                        ))}
                      </span>
                      <span className="mt-1 block text-sm font-medium tabular-nums">{formatHuf(order.totalHuf)}</span>
                    </button>
                    <div className="mt-2 flex gap-2">
                      <Button
                        variant="outline"
                        className="h-11 flex-1 border-warning font-semibold"
                        disabled={busy}
                        onClick={() => onApprove(order.orderId)}
                      >
                        {t.drawer.approve}
                      </Button>
                      <Button
                        variant="outline"
                        className="h-11 flex-1"
                        disabled={busy}
                        onClick={() => onReject(order.orderId, order.ticketNo)}
                      >
                        {t.drawer.reject}
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {board.ready.length > 0 && (
            <section aria-labelledby="drawer-ready">
              <h3 id="drawer-ready" className="px-4 pt-4 pb-1 text-sm font-semibold text-success">
                {t.drawer.ready}
              </h3>
              <ul>
                {board.ready.map((item) => (
                  <li key={item.itemId} className="flex items-center gap-3 border-t border-border px-4 py-3 first:border-t-0">
                    <button
                      type="button"
                      className="min-w-0 flex-1 rounded-md text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                      onClick={() => onOpenTable(item.tableSessionId)}
                      aria-label={`${t.drawer.openTable}: ${item.tableLabel}`}
                    >
                      <span className="block font-medium">
                        <span className="tabular-nums">{item.quantity} ×</span> {item.nameHu}
                      </span>
                      <span className="block text-sm text-muted-foreground">
                        {item.tableLabel} · {t.drawer.station[item.station]} ·{" "}
                        <span className="tabular-nums">{timeOf(item.readyAt)}</span>
                      </span>
                    </button>
                    <Button
                      variant="outline"
                      className="h-11 border-success px-4 text-success"
                      disabled={busy}
                      onClick={() => onServed(item)}
                    >
                      {t.drawer.served}
                    </Button>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
