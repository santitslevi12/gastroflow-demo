import type { KdsItem, KdsItemStatus } from "@/lib/kds/types";

/**
 * Pure board shaping for the KDS views. Work areas contain only fired items;
 * held items are listed separately ("Várakoztatva", CLAUDE.md §5.3).
 */

const COURSE_ORDER: Record<KdsItem["course"], number> = { drink: 0, starter: 1, main: 2, dessert: 3 };

function firedTime(item: KdsItem): number {
  const value = item.firedAt ? Date.parse(item.firedAt) : Number.NaN;
  return Number.isNaN(value) ? Number.MAX_SAFE_INTEGER : value;
}

function byFiredThenTicket(a: KdsItem, b: KdsItem): number {
  return firedTime(a) - firedTime(b) || a.ticketNo - b.ticketNo || a.id.localeCompare(b.id);
}

export function firedItems(items: readonly KdsItem[]): KdsItem[] {
  return items.filter((item) => item.courseStatus === "fired");
}

export function heldItems(items: readonly KdsItem[]): KdsItem[] {
  return items
    .filter((item) => item.courseStatus === "held")
    .sort(
      (a, b) =>
        Date.parse(a.orderCreatedAt) - Date.parse(b.orderCreatedAt) ||
        a.ticketNo - b.ticketNo ||
        COURSE_ORDER[a.course] - COURSE_ORDER[b.course] ||
        a.id.localeCompare(b.id),
    );
}

export type BoardColumns = Record<KdsItemStatus, KdsItem[]>;

export function toColumns(items: readonly KdsItem[]): BoardColumns {
  const columns: BoardColumns = { queued: [], preparing: [], ready: [] };
  for (const item of firedItems(items)) columns[item.itemStatus].push(item);
  for (const list of Object.values(columns)) list.sort(byFiredThenTicket);
  return columns;
}

export interface KdsTicket {
  orderId: string;
  ticketNo: number;
  tableLabel: string;
  source: KdsItem["source"];
  orderCreatedAt: string;
  /** Fired items of this station, oldest first, then by course. */
  items: KdsItem[];
  /** The item whose timer represents the ticket: the oldest one not ready yet, else the first. */
  timerItem: KdsItem;
}

export function toTickets(items: readonly KdsItem[]): KdsTicket[] {
  const groups = new Map<string, KdsItem[]>();
  for (const item of firedItems(items)) {
    const list = groups.get(item.orderId) ?? [];
    list.push(item);
    groups.set(item.orderId, list);
  }
  const tickets: KdsTicket[] = [];
  for (const [orderId, list] of groups) {
    list.sort(
      (a, b) => firedTime(a) - firedTime(b) || COURSE_ORDER[a.course] - COURSE_ORDER[b.course] || a.id.localeCompare(b.id),
    );
    const first = list[0];
    tickets.push({
      orderId,
      ticketNo: first.ticketNo,
      tableLabel: first.tableLabel,
      source: first.source,
      orderCreatedAt: first.orderCreatedAt,
      items: list,
      timerItem: list.find((item) => item.itemStatus !== "ready") ?? first,
    });
  }
  return tickets.sort((a, b) => firedTime(a.items[0]) - firedTime(b.items[0]) || a.ticketNo - b.ticketNo);
}

export type TicketAction =
  | { kind: "start"; items: KdsItem[] }
  | { kind: "ready"; items: KdsItem[] }
  | { kind: "none" };

/** The ticket's one primary action: start everything queued, else finish everything preparing. */
export function ticketAction(ticket: Pick<KdsTicket, "items">): TicketAction {
  const queued = ticket.items.filter((item) => item.itemStatus === "queued");
  if (queued.length > 0) return { kind: "start", items: queued };
  const preparing = ticket.items.filter((item) => item.itemStatus === "preparing");
  if (preparing.length > 0) return { kind: "ready", items: preparing };
  return { kind: "none" };
}

/** Active orders with at least one fired item on this station. */
export function activeTicketCount(items: readonly KdsItem[]): number {
  return new Set(firedItems(items).map((item) => item.orderId)).size;
}

/** Every visible item of one order (fired and held), for printing and voids. */
export function itemsOfOrder(items: readonly KdsItem[], orderId: string): KdsItem[] {
  return items
    .filter((item) => item.orderId === orderId)
    .sort(
      (a, b) =>
        (a.courseStatus === b.courseStatus ? 0 : a.courseStatus === "fired" ? -1 : 1) ||
        COURSE_ORDER[a.course] - COURSE_ORDER[b.course] ||
        a.id.localeCompare(b.id),
    );
}
