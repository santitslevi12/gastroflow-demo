/**
 * Display formatting (CLAUDE.md §6): `4 290 Ft`. The hu-HU locale does not
 * group four-digit numbers by default, so grouping is forced. Render the result
 * inside an element with `tabular-nums`.
 */
const hufFormatter = new Intl.NumberFormat("hu-HU", {
  style: "currency",
  currency: "HUF",
  maximumFractionDigits: 0,
  minimumFractionDigits: 0,
  useGrouping: "always",
});

export function formatHuf(amount: number): string {
  if (!Number.isSafeInteger(amount)) throw new RangeError("amount must be an integer HUF value");
  return hufFormatter.format(amount);
}

/** Signed delta for modifier options: `+300 Ft`, `−600 Ft`. */
export function formatHufDelta(amount: number): string {
  if (amount === 0) return "";
  return amount > 0 ? `+${formatHuf(amount)}` : `−${formatHuf(-amount)}`;
}

const pctFormatter = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 2 });

/** Basis points → `10` or `12,5` (hu-HU decimal comma). */
export function formatPct(basisPoints: number): string {
  return pctFormatter.format(basisPoints / 100);
}
