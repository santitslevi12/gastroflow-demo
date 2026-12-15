import Link from "next/link";
import { cn } from "cn";
import { EVENT_TYPES } from "@/lib/admin/event-types";
import { tableLabel } from "@/lib/admin/table-label";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import type { EventLogEntry, EventLogPage, EventTableRef } from "@/lib/services/admin-events";
import type { EventLogQuery } from "@/lib/validation/admin";

const t = hu.admin.events;
const methods = hu.admin.overview.methods as Record<string, string>;

const control =
  "h-10 rounded-md border border-input bg-surface px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50";
const th = "py-2 pr-4 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground";
const td = "py-2 pr-4 align-top";

function tableName(table: EventTableRef | null): string {
  return table ? tableLabel(table) : "";
}

function detailOf(entry: EventLogEntry): string {
  const parts: string[] = [];
  if (entry.itemName) parts.push(t.itemDetail(entry.itemName, entry.quantity ?? undefined));
  if (entry.statusFrom && entry.statusTo) {
    parts.push(t.statusChange(t.itemStatus[entry.statusFrom] ?? entry.statusFrom, t.itemStatus[entry.statusTo] ?? entry.statusTo));
  }
  if (entry.method && entry.amountHuf !== null) parts.push(t.payment(methods[entry.method] ?? entry.method, formatHuf(entry.amountHuf)));
  if (entry.qrEnabled !== null) parts.push(`${hu.admin.events.qrLabel}: ${entry.qrEnabled ? t.qrOn : t.qrOff}`);
  if (entry.fromTable && entry.toTable) parts.push(t.transfer(tableName(entry.fromTable), tableName(entry.toTable)));
  return parts.join(" · ");
}

function actorOf(entry: EventLogEntry): string {
  if (entry.actorType === "guest") return t.actors.guest;
  if (entry.actorType === "system") return t.actors.system;
  return entry.actorName ?? t.actors.unknownStaff;
}

function hrefWith(slug: string, query: EventLogQuery, cursor: string | null): string {
  const params = new URLSearchParams();
  if (query.date) params.set("date", query.date);
  if (query.type) params.set("type", query.type);
  if (query.staffId) params.set("staff", query.staffId);
  if (cursor) params.set("c", cursor);
  const search = params.toString();
  return `/r/${slug}/admin/events${search ? `?${search}` : ""}`;
}

export function EventsView({ slug, query, page }: { slug: string; query: EventLogQuery; page: EventLogPage }) {
  const time = new Intl.DateTimeFormat("hu-HU", {
    timeZone: page.timezone,
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const filtered = Boolean(query.date || query.type || query.staffId);

  return (
    <div className="grid gap-4">
      <form method="get" action={`/r/${slug}/admin/events`} className="flex flex-wrap items-end gap-3 border-b border-border pb-4">
        <h2 className="sr-only">{t.filters}</h2>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t.date}</span>
          <input type="date" name="date" defaultValue={query.date ?? ""} className={cn(control, "tabular-nums")} />
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t.type}</span>
          <select name="type" defaultValue={query.type ?? ""} className={control}>
            <option value="">{t.allTypes}</option>
            {EVENT_TYPES.map((type) => (
              <option key={type} value={type}>
                {t.types[type]}
              </option>
            ))}
          </select>
        </label>
        <label className="grid gap-1 text-sm">
          <span className="font-medium">{t.staff}</span>
          <select name="staff" defaultValue={query.staffId ?? ""} className={control}>
            <option value="">{t.allStaff}</option>
            {page.staffOptions.map((member) => (
              <option key={member.id} value={member.id}>
                {member.isActive ? member.name : `${member.name} (${hu.admin.common.inactive.toLowerCase()})`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          className="h-10 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {t.apply}
        </button>
        {filtered ? (
          <Link href={`/r/${slug}/admin/events`} className="h-10 content-center px-2 text-sm underline underline-offset-4">
            {t.reset}
          </Link>
        ) : null}
      </form>

      {page.entries.length === 0 ? (
        <p className="py-6 text-sm text-muted-foreground">{t.empty}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>{t.time}</th>
                <th scope="col" className={th}>{t.type}</th>
                <th scope="col" className={th}>{t.table}</th>
                <th scope="col" className={th}>{t.ticket}</th>
                <th scope="col" className={th}>{t.actor}</th>
                <th scope="col" className={th}>{t.reason}</th>
                <th scope="col" className={th}>{t.details}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {page.entries.map((entry) => (
                <tr key={entry.id}>
                  <td className={cn(td, "whitespace-nowrap font-mono tabular-nums")}>
                    <time dateTime={entry.createdAt}>{time.format(new Date(entry.createdAt))}</time>
                  </td>
                  <td className={cn(td, "font-medium")}>{t.types[entry.eventType] ?? entry.eventType}</td>
                  <td className={cn(td, "whitespace-nowrap")}>{tableName(entry.table)}</td>
                  <td className={cn(td, "font-mono tabular-nums")}>{entry.ticketNo ? `#${entry.ticketNo}` : ""}</td>
                  <td className={td}>{actorOf(entry)}</td>
                  <td className={td}>{entry.reason ? (t.reasons[entry.reason] ?? entry.reason) : ""}</td>
                  <td className={cn(td, "tabular-nums text-muted-foreground")}>{detailOf(entry)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {query.cursor || page.nextCursor ? (
        <nav className="flex flex-wrap items-center gap-4 text-sm" aria-label={t.title}>
          {query.cursor ? (
            <Link href={hrefWith(slug, query, null)} className="underline underline-offset-4">
              {t.first}
            </Link>
          ) : null}
          {page.nextCursor ? (
            <Link
              href={hrefWith(slug, query, page.nextCursor)}
              className="inline-flex h-10 items-center rounded-md border border-border bg-surface px-4 font-medium hover:bg-muted"
            >
              {t.older}
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
