import { allergenLabels } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";
import { formatTime } from "@/lib/kds/timing";
import type { KdsItem, KdsStation } from "@/lib/kds/types";

/**
 * Kitchen ticket for printing (80 mm friendly, black on white). Hidden on
 * screen; `@media print` in globals.css shows only `[data-print-root]`.
 */
export function KdsPrintTicket({
  station,
  items,
  printedAt,
}: {
  station: KdsStation;
  items: KdsItem[];
  printedAt: number;
}) {
  const first = items[0];
  if (!first) return null;
  return (
    <div data-print-root="" className="kds-print-ticket">
      <p className="kds-print-small">
        {hu.kds.print.title} · {hu.roles[station]}
      </p>
      <p className="kds-print-table">{first.tableLabel}</p>
      <p className="kds-print-ticket-no">{hu.kds.ticketNo(first.ticketNo)}</p>
      <p className="kds-print-small">
        {hu.kds.source[first.source]} · {hu.kds.print.orderedAt(formatTime(first.orderCreatedAt))}
      </p>
      <hr />
      <ul>
        {items.map((item) => (
          <li key={item.id} className="kds-print-item">
            <p className="kds-print-name">
              {item.activeQty} × {item.nameHu}
            </p>
            {item.courseStatus === "held" ? <p className="kds-print-small">[{hu.kds.held.title}]</p> : null}
            {item.modifiers.map((modifier, index) => (
              <p key={`${modifier.labelHu}-${index}`} className="kds-print-mod">
                – {modifier.labelHu}
              </p>
            ))}
            {item.note ? <p className="kds-print-note">{item.note}</p> : null}
            {item.allergens.length > 0 ? (
              <p className="kds-print-small">
                {hu.kds.allergens}: {item.allergens.map((code) => allergenLabels.hu[code]).join(", ")}
              </p>
            ) : null}
          </li>
        ))}
      </ul>
      <hr />
      <p className="kds-print-small">{hu.kds.print.printedAt(formatTime(new Date(printedAt).toISOString()))}</p>
    </div>
  );
}
