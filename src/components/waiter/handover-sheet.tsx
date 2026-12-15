import { hu } from "@/lib/i18n/hu";
import { formatHuf, formatHufDelta } from "@/lib/money/format";
import type { HandoverData } from "@/lib/waiter/types";

const h = hu.handover;

function formatDateTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("hu-HU", {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={strong ? "flex justify-between gap-3 text-base font-semibold" : "flex justify-between gap-3"}>
      <dt>{label}</dt>
      <dd className="tabular-nums">{value}</dd>
    </div>
  );
}

/**
 * "Pénztári átadólap" (CLAUDE.md §1, §6): an informational summary of one
 * payment, printable on 80 mm rolls. Always ends with the fixed footer.
 */
export function HandoverSheet({ data }: { data: HandoverData }) {
  const vatTotals = data.vat.reduce(
    (acc, group) => ({ net: acc.net + group.netHuf, vat: acc.vat + group.vatHuf, gross: acc.gross + group.grossHuf }),
    { net: 0, vat: 0, gross: 0 },
  );
  return (
    <article
      data-print-sheet=""
      className="mx-auto flex w-full max-w-md flex-col gap-4 rounded-lg border border-border bg-surface p-5 text-sm"
    >
      <header className="flex flex-col gap-0.5 border-b border-border pb-3">
        <h1 className="text-lg font-semibold">{h.title}</h1>
        <p className="text-muted-foreground">{h.subtitle}</p>
        <p className="mt-2 font-medium">{data.restaurantName}</p>
      </header>

      <dl className="flex flex-col gap-1 border-b border-border pb-3">
        <Row label={h.table} value={data.tableLabel} />
        <Row label={h.dateTime} value={formatDateTime(data.createdAt, data.timezone)} />
        <Row label={h.method} value={hu.waiter.methods[data.method]} />
        {data.status === "refunded" && <Row label={h.status} value={h.refunded} />}
      </dl>

      <section aria-labelledby="handover-items" className="border-b border-border pb-3">
        <h2 id="handover-items" className="mb-1 font-semibold">
          {h.items}
        </h2>
        <ul className="flex flex-col gap-1">
          {data.lines.map((line, index) => (
            <li key={`${line.nameHu}-${index}`} className="flex justify-between gap-3">
              <span>
                {line.quantity !== null ? (
                  <span className="tabular-nums">{line.quantity} × </span>
                ) : null}
                {line.nameHu}
                {line.quantity === null ? <span className="text-muted-foreground"> ({h.proportional})</span> : null}
                <span className="block text-xs text-muted-foreground tabular-nums">
                  {formatHuf(line.unitPriceHuf)} · {line.vatRate}%
                </span>
              </span>
              <span className="tabular-nums">{formatHuf(line.amountHuf)}</span>
            </li>
          ))}
        </ul>
      </section>

      <dl className="flex flex-col gap-1 border-b border-border pb-3">
        <Row label={h.itemsGross} value={formatHuf(data.itemsGrossHuf)} />
        <Row label={data.serviceFeeWaived ? h.serviceFeeWaived : h.serviceFee} value={formatHuf(data.serviceFeeHuf)} />
        {data.tipHuf > 0 && <Row label={h.tip} value={formatHuf(data.tipHuf)} />}
        {data.roundingHuf !== 0 && <Row label={h.rounding} value={formatHufDelta(data.roundingHuf)} />}
        <div className="mt-1 border-t border-border pt-2">
          <Row label={h.total} value={formatHuf(data.totalHuf)} strong />
        </div>
      </dl>

      <section aria-labelledby="handover-vat" className="border-b border-border pb-3">
        <h2 id="handover-vat" className="mb-1 font-semibold">
          {h.vatTitle}
        </h2>
        <table className="w-full text-right tabular-nums">
          <thead>
            <tr className="text-xs text-muted-foreground">
              <th scope="col" className="text-left font-medium">
                {h.vatColumns.rate}
              </th>
              <th scope="col" className="font-medium">
                {h.vatColumns.net}
              </th>
              <th scope="col" className="font-medium">
                {h.vatColumns.vat}
              </th>
              <th scope="col" className="font-medium">
                {h.vatColumns.gross}
              </th>
            </tr>
          </thead>
          <tbody>
            {data.vat.map((group) => (
              <tr key={group.rate}>
                <th scope="row" className="text-left font-normal">
                  {group.rate}%
                </th>
                <td>{formatHuf(group.netHuf)}</td>
                <td>{formatHuf(group.vatHuf)}</td>
                <td>{formatHuf(group.grossHuf)}</td>
              </tr>
            ))}
            {data.vat.length > 1 && (
              <tr className="font-medium">
                <th scope="row" className="text-left">
                  {h.vatTotal}
                </th>
                <td>{formatHuf(vatTotals.net)}</td>
                <td>{formatHuf(vatTotals.vat)}</td>
                <td>{formatHuf(vatTotals.gross)}</td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      <footer className="text-xs text-muted-foreground">{h.footer}</footer>
    </article>
  );
}
