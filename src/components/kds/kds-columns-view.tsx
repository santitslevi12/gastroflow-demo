"use client";

import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { KdsItemBody } from "@/components/kds/kds-item-body";
import { KdsMoreMenu } from "@/components/kds/kds-item-menu";
import { Elapsed, itemUrgency, UrgencyBar, type KdsClock } from "@/components/kds/kds-timer";
import { hu } from "@/lib/i18n/hu";
import type { BoardColumns } from "@/lib/kds/board";
import type { KdsItem, KdsItemStatus } from "@/lib/kds/types";

const COLUMN_ORDER: KdsItemStatus[] = ["queued", "preparing", "ready"];

export interface ItemHandlers {
  onAdvance: (items: KdsItem[], to: "preparing" | "ready") => void;
  onVoid: (items: KdsItem[], itemId: string) => void;
  onPrint: (orderId: string) => void;
}

/** "Oszlopok": Várakozik / Készül / Kész, one card per item. */
export function KdsColumnsView({
  columns,
  clock,
  highlighted,
  busy,
  handlers,
}: {
  columns: BoardColumns;
  clock: KdsClock;
  highlighted: ReadonlySet<string>;
  busy: ReadonlySet<string>;
  handlers: ItemHandlers;
}) {
  return (
    <div className="grid min-h-0 flex-1 grid-cols-3 gap-3">
      {COLUMN_ORDER.map((status) => (
        <section key={status} aria-labelledby={`kds-col-${status}`} className="flex min-h-0 flex-col">
          <h2
            id={`kds-col-${status}`}
            className="flex items-baseline justify-between border-b border-border px-1 pb-2 text-base font-semibold"
          >
            {hu.kds.columns[status]}
            <span className="font-mono text-sm text-muted-foreground tabular-nums">{columns[status].length}</span>
          </h2>
          <ul className="flex flex-col gap-3 overflow-y-auto pt-3">
            {columns[status].length === 0 ? (
              <li className="px-1 text-sm text-muted-foreground">{hu.kds.emptyColumn}</li>
            ) : (
              columns[status].map((item) => (
                <li key={item.id}>
                  <KdsItemCard
                    item={item}
                    clock={clock}
                    highlighted={highlighted.has(item.id)}
                    busy={busy.has(item.id)}
                    handlers={handlers}
                  />
                </li>
              ))
            )}
          </ul>
        </section>
      ))}
    </div>
  );
}

function KdsItemCard({
  item,
  clock,
  highlighted,
  busy,
  handlers,
}: {
  item: KdsItem;
  clock: KdsClock;
  highlighted: boolean;
  busy: boolean;
  handlers: ItemHandlers;
}) {
  const { ms, urgency } = itemUrgency(item, clock);
  const action =
    item.itemStatus === "queued"
      ? { to: "preparing" as const, label: hu.kds.actions.start }
      : item.itemStatus === "preparing"
        ? { to: "ready" as const, label: hu.kds.actions.ready }
        : null;

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border bg-card",
        highlighted ? "border-primary ring-2 ring-primary" : "border-border",
      )}
    >
      <UrgencyBar urgency={urgency} />
      <div className="flex flex-col gap-3 p-3">
        <header className="flex items-baseline justify-between gap-2">
          <p className="min-w-0 truncate text-base font-semibold">
            {item.tableLabel}{" "}
            <span className="font-mono text-muted-foreground tabular-nums">{hu.kds.ticketNo(item.ticketNo)}</span>
          </p>
          <Elapsed ms={ms} urgency={urgency} pending={clock.now === 0} />
        </header>
        <KdsItemBody item={item} />
        <div className="flex items-center gap-2">
          {action ? (
            <Button
              className="h-14 flex-1 text-lg font-semibold"
              disabled={busy}
              onClick={() => handlers.onAdvance([item], action.to)}
            >
              {action.label}
            </Button>
          ) : (
            <p className="flex-1 text-base font-medium text-success">{hu.kds.itemStatus.ready}</p>
          )}
          <KdsMoreMenu
            label={`${hu.kds.actions.more}: ${item.nameHu}`}
            disabled={busy}
            onVoid={() => handlers.onVoid([item], item.id)}
            onPrint={() => handlers.onPrint(item.orderId)}
          />
        </div>
      </div>
    </article>
  );
}
