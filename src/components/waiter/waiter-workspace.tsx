"use client";

import { ArrowLeft, Banknote, Eye, EyeOff, Plus } from "lucide-react";
import { useState, type ReactNode } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { durationLabel } from "@/components/waiter/waiter-table-grid";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import { groupByCourse } from "@/lib/waiter/board";
import type { WaiterWorkspace, WorkspaceItem } from "@/lib/waiter/types";

const t = hu.waiter;

type DisplayStatus = keyof typeof t.workspace.itemStatus;

function displayStatus(item: WorkspaceItem): DisplayStatus {
  if (item.itemStatus === "cancelled") return "cancelled";
  if (item.orderStatus === "pending_approval") return "pending_approval";
  if (item.courseStatus === "held" && item.itemStatus === "queued") return "held";
  return item.itemStatus;
}

const STATUS_STYLE: Record<DisplayStatus, string> = {
  pending_approval: "text-warning",
  held: "text-muted-foreground",
  queued: "text-muted-foreground",
  preparing: "text-foreground",
  ready: "text-success font-medium",
  served: "text-muted-foreground",
  cancelled: "text-muted-foreground line-through",
};

export function TableWorkspace({
  workspace,
  selected,
  loading,
  busy,
  serverNow,
  onBack,
  onToggleQr,
  onFire,
  onServed,
  onApprove,
  onReject,
  onTransfer,
  onClose,
  onNewItem,
  onPay,
  payments,
}: {
  workspace: WaiterWorkspace | null;
  selected: boolean;
  loading: boolean;
  busy: boolean;
  serverNow: number;
  onBack: () => void;
  onToggleQr: (enabled: boolean) => void;
  onFire: (course: "main" | "dessert") => void;
  onServed: (item: WorkspaceItem) => void;
  onApprove: (orderId: string) => void;
  onReject: (orderId: string, ticketNo: number) => void;
  onTransfer: () => void;
  onClose: () => void;
  onNewItem: () => void;
  onPay: () => void;
  /** "Fizetések" list, rendered between the items and the action buttons. */
  payments?: ReactNode;
}) {
  const [pinVisible, setPinVisible] = useState(false);

  const back = (
    <Button variant="ghost" className="h-11 px-2 lg:hidden" onClick={onBack}>
      <ArrowLeft strokeWidth={1.5} aria-hidden />
      {t.workspace.back}
    </Button>
  );

  if (!selected) {
    return (
      <div className="rounded-lg border border-border bg-surface p-4 text-sm text-muted-foreground">{t.workspace.empty}</div>
    );
  }

  if (!workspace) {
    return (
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface p-4">
        {back}
        {loading ? (
          <div className="flex flex-col gap-3" aria-busy="true">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{t.workspace.closedMeanwhile}</p>
        )}
      </div>
    );
  }

  const groups = groupByCourse(workspace.items);

  return (
    <div className="flex flex-col rounded-lg border border-border bg-surface">
      <div className="flex flex-col gap-3 border-b border-border p-4">
        {back}
        <div className="flex items-start justify-between gap-3">
          <h2 className="text-xl font-semibold">{workspace.tableLabel}</h2>
          {workspace.status === "paying" && (
            <span className="rounded-md bg-muted px-1.5 py-0.5 text-xs font-medium">{t.state.paying}</span>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-3 text-sm">
          <div>
            <dt className="text-muted-foreground">{t.workspace.duration}</dt>
            <dd className="font-mono tabular-nums">{serverNow === 0 ? "" : durationLabel(workspace.openedAt, serverNow)}</dd>
          </div>
          <div>
            <dt className="text-muted-foreground">{t.workspace.total}</dt>
            <dd className="font-semibold tabular-nums">{formatHuf(workspace.totalHuf)}</dd>
          </div>
          {workspace.paidHuf > 0 && (
            <>
              <div>
                <dt className="text-muted-foreground">{t.workspace.paidAmount}</dt>
                <dd className="tabular-nums">{formatHuf(workspace.paidHuf)}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">{t.workspace.openAmount}</dt>
                <dd className="font-semibold tabular-nums">{formatHuf(workspace.openHuf)}</dd>
              </div>
            </>
          )}
        </dl>

        <div className="flex items-center justify-between gap-3">
          <label htmlFor="qr-ordering" className="flex min-h-11 flex-1 items-center text-sm font-medium">
            {t.workspace.qrOrdering}
          </label>
          <Switch
            id="qr-ordering"
            checked={workspace.qrOrderingEnabled}
            disabled={busy}
            onCheckedChange={(checked) => onToggleQr(checked)}
          />
        </div>

        {workspace.sessionPin && (
          <div className="flex items-center justify-between gap-3">
            <span className="text-sm font-medium" id="session-pin-label">
              {t.workspace.sessionPin}
            </span>
            <button
              type="button"
              aria-labelledby="session-pin-label"
              aria-pressed={pinVisible}
              onClick={() => setPinVisible((value) => !value)}
              className="flex h-12 items-center gap-2 rounded-md border border-border px-3 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="font-mono text-2xl font-semibold tracking-widest tabular-nums">
                {pinVisible ? workspace.sessionPin : "••••"}
              </span>
              {pinVisible ? (
                <EyeOff strokeWidth={1.5} className="size-4" aria-hidden />
              ) : (
                <Eye strokeWidth={1.5} className="size-4" aria-hidden />
              )}
              <span className="sr-only">{pinVisible ? t.workspace.hidePin : t.workspace.showPin}</span>
            </button>
          </div>
        )}
      </div>

      {workspace.pendingOrders.length > 0 && (
        <div className="flex flex-col gap-2 border-b border-border bg-warning-tint p-4">
          <p className="text-sm font-medium text-warning">{t.workspace.pendingBanner(workspace.pendingOrders.length)}</p>
          {workspace.pendingOrders.map((order) => (
            <div key={order.orderId} className="flex items-center gap-2">
              <span className="w-12 font-mono tabular-nums">{t.workspace.ticket(order.ticketNo)}</span>
              <Button
                variant="outline"
                className="h-11 flex-1 border-warning bg-surface font-semibold"
                disabled={busy}
                onClick={() => onApprove(order.orderId)}
              >
                {t.drawer.approve}
              </Button>
              <Button
                variant="outline"
                className="h-11 flex-1 bg-surface"
                disabled={busy}
                onClick={() => onReject(order.orderId, order.ticketNo)}
              >
                {t.drawer.reject}
              </Button>
            </div>
          ))}
        </div>
      )}

      {workspace.heldCourses.length > 0 && (
        <div className="flex flex-wrap gap-2 border-b border-border p-4">
          {workspace.heldCourses.map((course) => (
            <Button key={course} variant="outline" className="h-11 flex-1" disabled={busy} onClick={() => onFire(course)}>
              {t.workspace.fire[course]}
            </Button>
          ))}
        </div>
      )}

      <div className="flex-1">
        {groups.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">{t.workspace.noItems}</p>
        ) : (
          groups.map((group) => (
            <section key={group.course} aria-labelledby={`course-${group.course}`} className="border-b border-border">
              <h3 id={`course-${group.course}`} className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground uppercase">
                {t.workspace.course[group.course]}
              </h3>
              <ul>
                {group.items.map((item) => {
                  const status = displayStatus(item);
                  return (
                    <li key={item.id} className="flex items-center gap-3 px-4 py-2">
                      <div className="min-w-0 flex-1">
                        <p className={cn("text-sm", status === "cancelled" && "text-muted-foreground line-through")}>
                          <span className="tabular-nums">{item.quantity} ×</span> {item.nameHu}
                        </p>
                        {(item.modifiers.length > 0 || item.note) && (
                          <p className="text-xs text-muted-foreground">
                            {[item.modifiers.join(", "), item.note].filter(Boolean).join(" · ")}
                          </p>
                        )}
                        <p className={cn("text-xs", STATUS_STYLE[status])}>
                          <span className="font-mono tabular-nums">{t.workspace.ticket(item.ticketNo)}</span> ·{" "}
                          {t.workspace.itemStatus[status]}
                          {item.cancelledQuantity > 0 && status !== "cancelled" && (
                            <> · {t.workspace.cancelledQty(item.cancelledQuantity)}</>
                          )}
                        </p>
                      </div>
                      {status === "ready" ? (
                        <Button
                          variant="outline"
                          className="h-11 border-success px-3 text-success"
                          disabled={busy}
                          onClick={() => onServed(item)}
                        >
                          {t.workspace.served}
                        </Button>
                      ) : (
                        <span className="flex flex-col items-end text-sm tabular-nums">
                          {formatHuf(item.lineTotalHuf)}
                          {workspace.paidHuf > 0 && item.openHuf > 0 && item.openHuf < item.lineTotalHuf && (
                            <span className="text-xs text-muted-foreground">
                              {t.workspace.lineOpen(formatHuf(item.openHuf))}
                            </span>
                          )}
                        </span>
                      )}
                    </li>
                  );
                })}
              </ul>
            </section>
          ))
        )}
      </div>

      {payments}

      <div className="flex flex-col gap-2 p-4">
        <Button className="h-12 text-base" disabled={busy} onClick={onNewItem}>
          <Plus strokeWidth={1.5} aria-hidden />
          {t.workspace.newItem}
        </Button>
        <Button variant="outline" className="h-12 text-base" disabled={busy || workspace.openHuf === 0} onClick={onPay}>
          <Banknote strokeWidth={1.5} aria-hidden />
          {workspace.openHuf > 0 ? t.workspace.payAmount(formatHuf(workspace.openHuf)) : t.workspace.pay}
        </Button>
        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" disabled={busy} onClick={onTransfer}>
            {t.workspace.transfer}
          </Button>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onClose}>
            {t.workspace.close}
          </Button>
        </div>
      </div>
    </div>
  );
}
