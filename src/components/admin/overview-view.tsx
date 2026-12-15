import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "cn";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import type { AdminOverview } from "@/lib/services/admin-overview";
import type { RangeKind } from "@/lib/time/business-day";

const t = hu.admin.overview;
const RANGES: RangeKind[] = ["today", "yesterday", "last7"];

function formatDate(date: string): string {
  const [year, month, day] = date.split("-");
  return `${year}. ${month}. ${day}.`;
}

/** Thin horizontal bar (CSS only, no chart library). */
function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.max(2, Math.round((value / max) * 100)) : 0;
  return (
    <div className="h-2 w-full min-w-16 rounded-sm bg-muted" aria-hidden>
      {value > 0 ? <div className="h-2 rounded-sm bg-primary" style={{ width: `${pct}%` }} /> : null}
    </div>
  );
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="grid gap-2 border-b border-border pb-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {note ? <p className="text-sm text-muted-foreground">{note}</p> : null}
      {children}
    </section>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-40">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

const th = "py-2 pr-4 text-left text-xs font-medium uppercase tracking-wide text-muted-foreground";
const td = "py-2 pr-4 align-middle";

export function OverviewView({ slug, overview }: { slug: string; overview: AdminOverview }) {
  const maxRevenue = Math.max(0, ...overview.revenue.map((row) => row.totalHuf));
  const maxQty = Math.max(0, ...overview.topItems.map((row) => row.quantity));
  const maxVoid = Math.max(0, ...overview.voids.map((row) => row.count));
  const duration = (seconds: number | null) => (seconds === null ? t.noValue : t.duration(seconds));

  return (
    <div className="grid max-w-5xl gap-5">
      <div className="flex flex-wrap items-center gap-3">
        <nav aria-label={t.rangeLabel} className="flex gap-1 rounded-md border border-border bg-surface p-1">
          {RANGES.map((range) => (
            <Link
              key={range}
              href={`/r/${slug}/admin?range=${range}`}
              aria-current={overview.range === range ? "page" : undefined}
              className={cn(
                "rounded-md px-3 py-1.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                overview.range === range ? "bg-primary text-primary-foreground" : "hover:bg-muted",
              )}
            >
              {t.ranges[range]}
            </Link>
          ))}
        </nav>
        <p className="text-sm text-muted-foreground tabular-nums">
          {t.period(formatDate(overview.fromDate), formatDate(overview.toDate))}
        </p>
      </div>

      <Section title={t.revenue} note={t.revenueNote}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-border">
              <tr>
                <th scope="col" className={th}>{t.method}</th>
                <th scope="col" className={cn(th, "text-right")}>{t.payments}</th>
                <th scope="col" className={cn(th, "text-right")}>{t.total}</th>
                <th scope="col" className={cn(th, "w-1/3")}><span className="sr-only">{t.total}</span></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {overview.revenue.map((row) => (
                <tr key={row.method}>
                  <th scope="row" className={cn(td, "text-left font-medium")}>{t.methods[row.method]}</th>
                  <td className={cn(td, "text-right tabular-nums")}>{row.count}</td>
                  <td className={cn(td, "text-right tabular-nums")}>{formatHuf(row.totalHuf)}</td>
                  <td className={td}><Bar value={row.totalHuf} max={maxRevenue} /></td>
                </tr>
              ))}
              <tr className="font-semibold">
                <th scope="row" className={cn(td, "text-left")}>{t.totalAll}</th>
                <td className={cn(td, "text-right tabular-nums")}>{overview.revenue.reduce((sum, row) => sum + row.count, 0)}</td>
                <td className={cn(td, "text-right tabular-nums")}>{formatHuf(overview.revenueTotalHuf)}</td>
                <td className={td} />
              </tr>
            </tbody>
          </table>
        </div>
        <dl className="mt-2 flex flex-wrap gap-x-10 gap-y-3">
          <Stat label={t.serviceFee} value={formatHuf(overview.serviceFeeHuf)} />
          <Stat label={t.tips} value={formatHuf(overview.tipHuf)} />
          <Stat label={t.sessions} value={String(overview.closedSessions)} />
          <Stat
            label={t.averagePerSession}
            value={overview.averagePerSessionHuf === null ? t.noValue : formatHuf(overview.averagePerSessionHuf)}
          />
        </dl>
      </Section>

      <Section title={t.kitchenTitle}>
        {overview.stations.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.empty}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border">
                <tr>
                  <th scope="col" className={th}>{t.station}</th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {t.prep}
                    <span className="block font-normal normal-case tracking-normal">{t.prepHint}</span>
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>
                    {t.wait}
                    <span className="block font-normal normal-case tracking-normal">{t.waitHint}</span>
                  </th>
                  <th scope="col" className={cn(th, "text-right")}>{t.items}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {overview.stations.map((row) => (
                  <tr key={row.station}>
                    <th scope="row" className={cn(td, "text-left font-medium")}>{t.stations[row.station]}</th>
                    <td className={cn(td, "text-right font-mono tabular-nums")}>{duration(row.prepAvgSeconds)}</td>
                    <td className={cn(td, "text-right font-mono tabular-nums")}>{duration(row.waitAvgSeconds)}</td>
                    <td className={cn(td, "text-right tabular-nums")}>{row.waitCount}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title={t.topItems}>
          {overview.topItems.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.empty}</p>
          ) : (
            <ol className="grid gap-2 text-sm">
              {overview.topItems.map((row, index) => (
                <li key={row.menuItemId} className="grid grid-cols-[1.5rem_1fr_auto] items-center gap-x-3 gap-y-1">
                  <span className="font-mono text-muted-foreground tabular-nums">{index + 1}.</span>
                  <span className="truncate font-medium">{row.nameHu}</span>
                  <span className="tabular-nums">{t.quantityValue(row.quantity)}</span>
                  <span />
                  <span className="col-span-2"><Bar value={row.quantity} max={maxQty} /></span>
                </li>
              ))}
            </ol>
          )}
        </Section>

        <Section title={t.voids}>
          {overview.voids.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t.empty}</p>
          ) : (
            <ul className="grid gap-2 text-sm">
              {overview.voids.map((row) => (
                <li key={row.reason} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
                  <span className="font-medium">{t.voidReasons[row.reason] ?? t.voidReasons.unknown}</span>
                  <span className="tabular-nums">{row.count}</span>
                  <span className="col-span-2"><Bar value={row.count} max={maxVoid} /></span>
                </li>
              ))}
            </ul>
          )}
        </Section>
      </div>
    </div>
  );
}
