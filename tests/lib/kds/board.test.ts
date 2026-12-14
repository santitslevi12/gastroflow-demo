import { describe, expect, it } from "vitest";
import { activeTicketCount, heldItems, itemsOfOrder, ticketAction, toColumns, toTickets } from "@/lib/kds/board";
import { createNewItemTracker } from "@/lib/kds/new-items";
import type { KdsItem } from "@/lib/kds/types";

let counter = 0;
function make(partial: Partial<KdsItem>): KdsItem {
  counter += 1;
  return {
    id: `item-${String(counter).padStart(3, "0")}`,
    orderId: "order-a",
    ticketNo: 1,
    source: "guest",
    orderCreatedAt: "2026-12-14T18:00:00.000Z",
    tableLabel: "Asztal 1",
    nameHu: "Leves",
    activeQty: 1,
    modifiers: [],
    note: null,
    allergens: [],
    course: "starter",
    courseStatus: "fired",
    itemStatus: "queued",
    firedAt: "2026-12-14T18:00:00.000Z",
    startedAt: null,
    readyAt: null,
    version: 1,
    ...partial,
  };
}

describe("toColumns / heldItems", () => {
  it("puts fired items in Várakozik / Készül / Kész, oldest first; held items stay out", () => {
    const late = make({ firedAt: "2026-12-14T18:10:00.000Z" });
    const early = make({ firedAt: "2026-12-14T18:01:00.000Z" });
    const preparing = make({ itemStatus: "preparing" });
    const ready = make({ itemStatus: "ready" });
    const held = make({ courseStatus: "held", firedAt: null, course: "main" });
    const columns = toColumns([late, held, preparing, early, ready]);
    expect(columns.queued.map((item) => item.id)).toEqual([early.id, late.id]);
    expect(columns.preparing).toEqual([preparing]);
    expect(columns.ready).toEqual([ready]);
    expect(heldItems([late, held, ready])).toEqual([held]);
  });
});

describe("toTickets / ticketAction", () => {
  it("groups fired items by order, oldest ticket first", () => {
    const a1 = make({ orderId: "a", ticketNo: 7, firedAt: "2026-12-14T18:05:00.000Z" });
    const b1 = make({ orderId: "b", ticketNo: 8, firedAt: "2026-12-14T18:02:00.000Z" });
    const a2 = make({ orderId: "a", ticketNo: 7, course: "drink", firedAt: "2026-12-14T18:05:00.000Z" });
    const heldA = make({ orderId: "a", courseStatus: "held", firedAt: null });
    const tickets = toTickets([a1, b1, a2, heldA]);
    expect(tickets.map((ticket) => ticket.ticketNo)).toEqual([8, 7]);
    expect(tickets[1].items.map((item) => item.id)).toEqual([a2.id, a1.id]);
    expect(activeTicketCount([a1, b1, a2, heldA])).toBe(2);
    expect(activeTicketCount([heldA])).toBe(0);
  });

  it("the ticket's primary action starts queued items first, then finishes preparing ones", () => {
    const queued = make({});
    const preparing = make({ itemStatus: "preparing" });
    const ready = make({ itemStatus: "ready" });
    expect(ticketAction({ items: [queued, preparing, ready] })).toEqual({ kind: "start", items: [queued] });
    expect(ticketAction({ items: [preparing, ready] })).toEqual({ kind: "ready", items: [preparing] });
    expect(ticketAction({ items: [ready] })).toEqual({ kind: "none" });
  });

  it("the ticket timer follows the oldest item that is not ready", () => {
    const ready = make({ orderId: "t", itemStatus: "ready", firedAt: "2026-12-14T18:00:00.000Z" });
    const open = make({ orderId: "t", firedAt: "2026-12-14T18:03:00.000Z" });
    expect(toTickets([ready, open])[0].timerItem).toBe(open);
    expect(toTickets([ready])[0].timerItem).toBe(ready);
  });

  it("itemsOfOrder lists fired items before held ones", () => {
    const held = make({ orderId: "p", courseStatus: "held", firedAt: null, course: "main" });
    const fired = make({ orderId: "p", course: "dessert" });
    expect(itemsOfOrder([held, fired, make({ orderId: "q" })], "p")).toEqual([fired, held]);
  });
});

describe("new item tracker", () => {
  it("seeds on the first snapshot, then reports only new fired items once", () => {
    const tracker = createNewItemTracker();
    const a = make({});
    const held = make({ courseStatus: "held", firedAt: null });
    expect(tracker.next([a, held])).toEqual([]);
    const b = make({});
    expect(tracker.next([a, b, held])).toEqual([b.id]);
    expect(tracker.next([a, b])).toEqual([]);
    // The held item gets fired by the waiter → it is new.
    expect(tracker.next([a, b, { ...held, courseStatus: "fired" }])).toEqual([held.id]);
  });

  it("ignores items marked as known (fired from this tablet)", () => {
    const tracker = createNewItemTracker();
    tracker.next([]);
    const local = make({});
    tracker.markKnown([local.id]);
    expect(tracker.next([local])).toEqual([]);
  });
});
