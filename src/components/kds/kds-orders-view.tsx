"use client";

import { cn } from "cn";
import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { ItemHandlers } from "@/components/kds/kds-columns-view";
import { KdsItemBody } from "@/components/kds/kds-item-body";
import { KdsMoreMenu } from "@/components/kds/kds-item-menu";
import { Elapsed, itemUrgency, UrgencyBar, type KdsClock } from "@/components/kds/kds-timer";
import { hu } from "@/lib/i18n/hu";
import { ticketAction, type KdsTicket } from "@/lib/kds/board";

/** "Rendelésenként": one ticket per order with one primary button for the whole ticket. */
export function KdsOrdersView({
  tickets,
  clock,
  highlighted,
  busy,
  handlers,
}: {
  tickets: KdsTicket[];
  clock: KdsClock;
  highlighted: ReadonlySet<string>;
  busy: ReadonlySet<string>;
  handlers: ItemHandlers;
}) {
  return (
    <ul className="grid min-h-0 flex-1 auto-rows-min grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-3 overflow-y-auto">
      {tickets.map((ticket) => (
        <li key={ticket.orderId}>
          <KdsTicketCard
            ticket={ticket}
            clock={clock}
            highlighted={ticket.items.some((item) => highlighted.has(item.id))}
            busy={ticket.items.some((item) => busy.has(item.id))}
            handlers={handlers}
          />
        </li>
      ))}
    </ul>
  );
}

function KdsTicketCard({
  ticket,
  clock,
  highlighted,
  busy,
  handlers,
}: {
  ticket: KdsTicket;
  clock: KdsClock;
  highlighted: boolean;
  busy: boolean;
  handlers: ItemHandlers;
}) {
  const { ms, urgency } = itemUrgency(ticket.timerItem, clock);
  const action = ticketAction(ticket);
  const allSingle = ticket.items.length === 1;

  return (
    <article
      className={cn(
        "flex flex-col overflow-hidden rounded-lg border bg-card",
        highlighted ? "border-primary ring-2 ring-primary" : "border-border",
      )}
    >
      <UrgencyBar urgency={urgency} />
      <header className="flex items-start justify-between gap-2 border-b border-border p-3">
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold">{ticket.tableLabel}</p>
          <p className="text-sm text-muted-foreground">
            <span className="font-mono tabular-nums">{hu.kds.ticketNo(ticket.ticketNo)}</span> ·{" "}
            {hu.kds.source[ticket.source]}
          </p>
        </div>
        <Elapsed ms={ms} urgency={urgency} pending={clock.now === 0} />
      </header>
      <ul className="flex flex-col">
        {ticket.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 border-b border-border px-3 py-2.5">
            <KdsItemBody item={item} size="md" />
            <span
              className={cn(
                "shrink-0 pt-1 text-sm font-medium",
                item.itemStatus === "ready" ? "text-success" : "text-muted-foreground",
              )}
            >
              {hu.kds.itemStatus[item.itemStatus]}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex items-center gap-2 p-3">
        {action.kind === "none" ? (
          <p className="flex-1 text-base font-medium text-success">{hu.kds.itemStatus.ready}</p>
        ) : (
          <Button
            className="h-14 flex-1 text-lg font-semibold"
            disabled={busy}
            onClick={() => handlers.onAdvance(action.items, action.kind === "start" ? "preparing" : "ready")}
          >
            {action.kind === "start"
              ? allSingle || action.items.length === 1
                ? hu.kds.actions.start
                : hu.kds.actions.startAll
              : allSingle || action.items.length === 1
                ? hu.kds.actions.ready
                : hu.kds.actions.readyAll}
          </Button>
        )}
        <Button
          variant="outline"
          className="size-12 shrink-0"
          aria-label={`${hu.kds.actions.print}: ${ticket.tableLabel} ${hu.kds.ticketNo(ticket.ticketNo)}`}
          onClick={() => handlers.onPrint(ticket.orderId)}
        >
          <Printer strokeWidth={1.5} className="size-5" aria-hidden />
        </Button>
        <KdsMoreMenu
          label={`${hu.kds.actions.more}: ${ticket.tableLabel} ${hu.kds.ticketNo(ticket.ticketNo)}`}
          disabled={busy}
          onVoid={() => handlers.onVoid(ticket.items, ticket.items[0].id)}
        />
      </div>
    </article>
  );
}
