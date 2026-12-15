/**
 * Money math (CLAUDE.md §6). Pure, integer HUF only, no float rounding, no I/O.
 *
 * - Prices are gross (VAT-inclusive) integers.
 * - VAT is summarized per rate: net = roundHalfUp(gross × 100, 100 + rate).
 * - The service fee is roundHalfUp(itemsGross × pct / 100), allocated to the
 *   VAT groups by largest remainder so the parts sum exactly.
 * - Tip and cash rounding sit outside the VAT summary.
 *
 * create_payment_tx (supabase/migrations/0006_payments.sql) re-derives every
 * amount produced here and rejects any mismatch, so this file and the SQL must
 * stay in step (same tie-breaks: lower index / lower VAT rate first).
 */

// BigInt constants without literals (tsconfig targets below ES2020).
const ZERO = BigInt(0);
const ONE = BigInt(1);
const TWO = BigInt(2);

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be a safe integer`);
}

function assertNonNegative(value: number, label: string): void {
  assertSafeInteger(value, label);
  if (value < 0) throw new RangeError(`${label} must not be negative`);
}

/**
 * numerator / denominator rounded half away from zero, on integers.
 * Example: roundHalfUp(5, 2) = 3, roundHalfUp(-5, 2) = -3.
 */
export function roundHalfUp(numerator: number, denominator: number): number {
  assertSafeInteger(numerator, "numerator");
  assertSafeInteger(denominator, "denominator");
  if (denominator === 0) throw new RangeError("denominator must not be 0");
  const sign = Math.sign(numerator) * Math.sign(denominator);
  const n = BigInt(Math.abs(numerator));
  const d = BigInt(Math.abs(denominator));
  const quotient = n / d;
  const remainder = n - quotient * d;
  const rounded = Number(remainder * TWO >= d ? quotient + ONE : quotient);
  return sign * rounded === 0 ? 0 : sign * rounded;
}

/**
 * Converts a percentage as stored in `numeric(4,2)` (e.g. 10, "12.5", "12.50")
 * to integer basis points (1000, 1250) without float arithmetic.
 */
export function pctToBasisPoints(pct: number | string): number {
  const text = typeof pct === "number" ? String(pct) : pct.trim();
  const match = /^(\d{1,3})(?:\.(\d{1,2}))?$/.exec(text);
  if (!match) throw new RangeError("percentage must have at most two decimals");
  const whole = Number(match[1]);
  const fraction = Number((match[2] ?? "").padEnd(2, "0"));
  return whole * 100 + fraction;
}

/** Service fee (`felszolgálási díj`): roundHalfUp(itemsGross × pct / 100). Max 15%. */
export function serviceFeeHuf(itemsGrossHuf: number, pctBasisPoints: number, waived = false): number {
  assertSafeInteger(itemsGrossHuf, "itemsGrossHuf");
  assertSafeInteger(pctBasisPoints, "pctBasisPoints");
  if (itemsGrossHuf < 0) throw new RangeError("itemsGrossHuf must not be negative");
  if (pctBasisPoints < 0 || pctBasisPoints > 1500) throw new RangeError("service fee must be between 0 and 15%");
  if (waived || pctBasisPoints === 0) return 0;
  return roundHalfUp(itemsGrossHuf * pctBasisPoints, 10_000);
}

// ---------------------------------------------------------------------------
// Lines and balances
// ---------------------------------------------------------------------------

export const VAT_RATES = [5, 27] as const;
export type VatRate = (typeof VAT_RATES)[number];

export const PAYMENT_METHODS = ["cash", "card", "szep_card"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

export const MAX_TIP_HUF = 999_999;

/** line_gross = active_qty × unit_price. */
export function lineGross(activeQty: number, unitPriceHuf: number): number {
  assertNonNegative(activeQty, "activeQty");
  assertNonNegative(unitPriceHuf, "unitPriceHuf");
  return activeQty * unitPriceHuf;
}

/** open_huf = line_gross − paid; never negative (a negative value is a data error). */
export function openHuf(lineGrossHuf: number, paidHuf: number): number {
  assertNonNegative(lineGrossHuf, "lineGrossHuf");
  assertNonNegative(paidHuf, "paidHuf");
  const open = lineGrossHuf - paidHuf;
  if (open < 0) throw new RangeError("paid exceeds the line total");
  return open;
}

/**
 * Splits `total` across `weights` proportionally so the parts sum exactly:
 * floor(total × w / W) each, then the leftover forints go one by one to the
 * largest remainders (ties: lower index first). Zero weights get 0.
 */
export function largestRemainder(total: number, weights: readonly number[]): number[] {
  assertNonNegative(total, "total");
  weights.forEach((weight) => assertNonNegative(weight, "weight"));
  const sum = weights.reduce((acc, weight) => acc + BigInt(weight), ZERO);
  if (sum === ZERO) {
    if (total !== 0) throw new RangeError("cannot allocate a positive total over zero weights");
    return weights.map(() => 0);
  }
  const t = BigInt(total);
  const floors = weights.map((weight) => (t * BigInt(weight)) / sum);
  const remainders = weights.map((weight, index) => t * BigInt(weight) - floors[index] * sum);
  let leftover = Number(t - floors.reduce((acc, part) => acc + part, ZERO));
  const order = weights
    .map((_, index) => index)
    .sort((a, b) => (remainders[b] > remainders[a] ? 1 : remainders[b] < remainders[a] ? -1 : a - b));
  const parts = floors.map(Number);
  for (const index of order) {
    if (leftover === 0) break;
    parts[index] += 1;
    leftover -= 1;
  }
  return parts;
}

// ---------------------------------------------------------------------------
// VAT summary
// ---------------------------------------------------------------------------

export interface VatGroup {
  rate: VatRate;
  itemsGrossHuf: number;
  serviceFeeHuf: number;
  /** itemsGross + serviceFee */
  grossHuf: number;
  netHuf: number;
  vatHuf: number;
}

/** Service fee parts per VAT group (groups ascending by rate), largest remainder. */
export function allocateFee(feeHuf: number, groups: readonly { rate: VatRate; itemsGrossHuf: number }[]): number[] {
  return largestRemainder(
    feeHuf,
    groups.map((group) => group.itemsGrossHuf),
  );
}

/**
 * ÁFA-összesítő: item gross grouped by rate (ascending), the service fee
 * allocated per rate, net/ÁFA computed per group (never per line).
 */
export function vatSummary(
  lines: readonly { vatRate: VatRate; amountHuf: number }[],
  serviceFeeHuf: number,
): VatGroup[] {
  const byRate = new Map<VatRate, number>();
  for (const line of lines) {
    assertNonNegative(line.amountHuf, "amountHuf");
    if (!VAT_RATES.includes(line.vatRate)) throw new RangeError("unknown VAT rate");
    if (line.amountHuf === 0) continue;
    byRate.set(line.vatRate, (byRate.get(line.vatRate) ?? 0) + line.amountHuf);
  }
  const groups = [...byRate.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([rate, itemsGrossHuf]) => ({ rate, itemsGrossHuf }));
  const feeParts = allocateFee(serviceFeeHuf, groups);
  return groups.map((group, index) => {
    const grossHuf = group.itemsGrossHuf + feeParts[index];
    const netHuf = roundHalfUp(grossHuf * 100, 100 + group.rate);
    return {
      rate: group.rate,
      itemsGrossHuf: group.itemsGrossHuf,
      serviceFeeHuf: feeParts[index],
      grossHuf,
      netHuf,
      vatHuf: grossHuf - netHuf,
    };
  });
}

// ---------------------------------------------------------------------------
// Cash rounding
// ---------------------------------------------------------------------------

/** Adjustment by last digit 0–9: 1–2 → down to 0, 3–4 → 5, 6–7 → 5, 8–9 → up to next 0. */
const CASH_ROUNDING_BY_DIGIT = [0, -1, -2, 2, 1, 0, -1, -2, 2, 1] as const;

/** Cash rounding difference for the final payable (applied to cash only). */
export function cashRounding(payableHuf: number): number {
  assertNonNegative(payableHuf, "payableHuf");
  return CASH_ROUNDING_BY_DIGIT[payableHuf % 10];
}

// ---------------------------------------------------------------------------
// Split helpers
// ---------------------------------------------------------------------------

export const MIN_SPLIT_PAYERS = 2;
export const MAX_SPLIT_PAYERS = 20;

/** Equal split: floor share for everyone, the remainder goes to the last payer. */
export function equalSplitShares(totalHuf: number, payers: number): number[] {
  assertNonNegative(totalHuf, "totalHuf");
  assertSafeInteger(payers, "payers");
  if (payers < 1) throw new RangeError("payers must be at least 1");
  const share = Math.floor(totalHuf / payers);
  return Array.from({ length: payers }, (_, index) =>
    index === payers - 1 ? totalHuf - share * (payers - 1) : share,
  );
}

/**
 * Open amount of the selected lines expected before payer `payerIndex`
 * (1-based) when every earlier payer paid their share: base − (k−1)·floor(base/N).
 */
export function equalSplitExpectedOpen(baseTotalHuf: number, payers: number, payerIndex: number): number {
  const shares = equalSplitShares(baseTotalHuf, payers);
  if (!Number.isSafeInteger(payerIndex) || payerIndex < 1 || payerIndex > payers) {
    throw new RangeError("payerIndex out of range");
  }
  return baseTotalHuf - shares.slice(0, payerIndex - 1).reduce((acc, share) => acc + share, 0);
}

/** Highest quantity the "Tételenkénti fizetés" stepper offers: ceil(open / unit). */
export function maxItemizedQuantity(unitPriceHuf: number, lineOpenHuf: number): number {
  assertNonNegative(lineOpenHuf, "lineOpenHuf");
  assertSafeInteger(unitPriceHuf, "unitPriceHuf");
  if (unitPriceHuf <= 0) throw new RangeError("unitPriceHuf must be positive");
  return Math.ceil(lineOpenHuf / unitPriceHuf);
}

/** Amount of `quantity` pieces of a line: min(quantity × unit, open). */
export function itemizedAmount(unitPriceHuf: number, lineOpenHuf: number, quantity: number): number {
  assertNonNegative(quantity, "quantity");
  if (quantity > maxItemizedQuantity(unitPriceHuf, lineOpenHuf)) {
    throw new RangeError("quantity exceeds the open quantity");
  }
  return Math.min(quantity * unitPriceHuf, lineOpenHuf);
}

// ---------------------------------------------------------------------------
// Payment quote
// ---------------------------------------------------------------------------

export interface QuoteLine {
  itemId: string;
  nameHu: string;
  unitPriceHuf: number;
  vatRate: VatRate;
  /** quantity − cancelled_quantity */
  activeQty: number;
  /** line gross − paid (completed payments) */
  openHuf: number;
}

export type QuoteSelection =
  | { mode: "full" }
  | { mode: "items"; lines: readonly { itemId: string; quantity: number }[] }
  | {
      mode: "equal";
      itemIds: readonly string[];
      payers: number;
      /** 1-based */
      payerIndex: number;
      /** Open amount of the selected lines when the split started. */
      baseTotalHuf: number;
    };

export interface QuoteInput {
  lines: readonly QuoteLine[];
  selection: QuoteSelection;
  feeBasisPoints: number;
  feeWaived: boolean;
  tipHuf: number;
  method: PaymentMethod;
}

export interface QuoteAllocation {
  itemId: string;
  nameHu: string;
  unitPriceHuf: number;
  vatRate: VatRate;
  amountHuf: number;
}

export interface EqualSplitInfo {
  payers: number;
  payerIndex: number;
  baseTotalHuf: number;
  shareHuf: number;
  /** Payers still to pay after this one. */
  remainingPayers: number;
}

export interface PaymentQuote {
  method: PaymentMethod;
  allocations: QuoteAllocation[];
  itemsGrossHuf: number;
  feeBasisPoints: number;
  serviceFeeWaived: boolean;
  serviceFeeHuf: number;
  tipHuf: number;
  /** items + fee + tip, before cash rounding */
  payableHuf: number;
  roundingHuf: number;
  totalHuf: number;
  vat: VatGroup[];
  split: EqualSplitInfo | null;
  /** Open amount of the whole session before this payment. */
  sessionOpenHuf: number;
  /** Open amount of the whole session after this payment. */
  remainingAfterHuf: number;
}

export type QuoteErrorCode = "nothing_to_pay" | "invalid_selection" | "split_stale";
export type QuoteResult = { ok: true; quote: PaymentQuote } | { ok: false; code: QuoteErrorCode };

function selectAllocations(
  lines: readonly QuoteLine[],
  selection: QuoteSelection,
): { ok: true; amounts: Map<string, number>; split: EqualSplitInfo | null } | { ok: false; code: QuoteErrorCode } {
  const byId = new Map(lines.map((line) => [line.itemId, line]));
  const amounts = new Map<string, number>();

  if (selection.mode === "full") {
    for (const line of lines) if (line.openHuf > 0) amounts.set(line.itemId, line.openHuf);
    return { ok: true, amounts, split: null };
  }

  if (selection.mode === "items") {
    for (const { itemId, quantity } of selection.lines) {
      const line = byId.get(itemId);
      if (!line || amounts.has(itemId) || !Number.isSafeInteger(quantity) || quantity < 0) {
        return { ok: false, code: "invalid_selection" };
      }
      if (quantity === 0) continue;
      if (line.openHuf === 0 || quantity > maxItemizedQuantity(line.unitPriceHuf, line.openHuf)) {
        return { ok: false, code: "invalid_selection" };
      }
      amounts.set(itemId, itemizedAmount(line.unitPriceHuf, line.openHuf, quantity));
    }
    return { ok: true, amounts, split: null };
  }

  const { payers, payerIndex, baseTotalHuf } = selection;
  if (
    !Number.isSafeInteger(payers) || payers < MIN_SPLIT_PAYERS || payers > MAX_SPLIT_PAYERS ||
    !Number.isSafeInteger(payerIndex) || payerIndex < 1 || payerIndex > payers ||
    !Number.isSafeInteger(baseTotalHuf) || baseTotalHuf <= 0 ||
    new Set(selection.itemIds).size !== selection.itemIds.length
  ) {
    return { ok: false, code: "invalid_selection" };
  }
  const selected: QuoteLine[] = [];
  for (const itemId of selection.itemIds) {
    const line = byId.get(itemId);
    if (!line) return { ok: false, code: "invalid_selection" };
    selected.push(line);
  }
  // Deterministic order, independent of how the client listed the ids.
  selected.sort((a, b) => (a.itemId < b.itemId ? -1 : a.itemId > b.itemId ? 1 : 0));
  const open = selected.reduce((acc, line) => acc + line.openHuf, 0);
  if (open !== equalSplitExpectedOpen(baseTotalHuf, payers, payerIndex)) {
    return { ok: false, code: "split_stale" };
  }
  const shareHuf = equalSplitShares(baseTotalHuf, payers)[payerIndex - 1];
  const parts = largestRemainder(
    shareHuf,
    selected.map((line) => line.openHuf),
  );
  selected.forEach((line, index) => {
    if (parts[index] > 0) amounts.set(line.itemId, parts[index]);
  });
  return {
    ok: true,
    amounts,
    split: { payers, payerIndex, baseTotalHuf, shareHuf, remainingPayers: payers - payerIndex },
  };
}

/** Builds the full quote for one payment from (server-loaded) line balances. */
export function buildPaymentQuote(input: QuoteInput): QuoteResult {
  for (const line of input.lines) {
    assertNonNegative(line.openHuf, "openHuf");
    assertNonNegative(line.activeQty, "activeQty");
  }
  assertNonNegative(input.tipHuf, "tipHuf");
  if (input.tipHuf > MAX_TIP_HUF) return { ok: false, code: "invalid_selection" };
  if (!PAYMENT_METHODS.includes(input.method)) return { ok: false, code: "invalid_selection" };

  const sessionOpenHuf = input.lines.reduce((acc, line) => acc + line.openHuf, 0);
  if (sessionOpenHuf === 0) return { ok: false, code: "nothing_to_pay" };

  const picked = selectAllocations(input.lines, input.selection);
  if (!picked.ok) return picked;

  const allocations: QuoteAllocation[] = input.lines
    .filter((line) => (picked.amounts.get(line.itemId) ?? 0) > 0)
    .map((line) => ({
      itemId: line.itemId,
      nameHu: line.nameHu,
      unitPriceHuf: line.unitPriceHuf,
      vatRate: line.vatRate,
      amountHuf: picked.amounts.get(line.itemId) ?? 0,
    }));
  const itemsGrossHuf = allocations.reduce((acc, allocation) => acc + allocation.amountHuf, 0);
  if (itemsGrossHuf === 0) return { ok: false, code: "nothing_to_pay" };

  const serviceFee = serviceFeeHuf(itemsGrossHuf, input.feeBasisPoints, input.feeWaived);
  const payableHuf = itemsGrossHuf + serviceFee + input.tipHuf;
  const roundingHuf = input.method === "cash" ? cashRounding(payableHuf) : 0;

  return {
    ok: true,
    quote: {
      method: input.method,
      allocations,
      itemsGrossHuf,
      feeBasisPoints: input.feeBasisPoints,
      serviceFeeWaived: input.feeWaived,
      serviceFeeHuf: serviceFee,
      tipHuf: input.tipHuf,
      payableHuf,
      roundingHuf,
      totalHuf: payableHuf + roundingHuf,
      vat: vatSummary(
        allocations.map((allocation) => ({ vatRate: allocation.vatRate, amountHuf: allocation.amountHuf })),
        serviceFee,
      ),
      split: picked.split,
      sessionOpenHuf,
      remainingAfterHuf: sessionOpenHuf - itemsGrossHuf,
    },
  };
}
