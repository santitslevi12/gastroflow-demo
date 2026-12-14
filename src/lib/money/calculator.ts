/**
 * Money math (CLAUDE.md §6). Pure, integer HUF only, no float rounding.
 *
 * Phase 2 needs only `roundHalfUp` and the service fee (guest preview line).
 * The VAT summary, fee allocation, cash rounding and split modes are added in
 * Phase 4B.
 */

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) throw new RangeError(`${label} must be a safe integer`);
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
  const n = Math.abs(numerator);
  const d = Math.abs(denominator);
  const quotient = Math.floor(n / d);
  const remainder = n - quotient * d;
  const rounded = remainder * 2 >= d ? quotient + 1 : quotient;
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
