/** Money helpers used by Phase 2 (CLAUDE.md §6): integer rounding, service fee, display format. */
import { describe, expect, it } from "vitest";
import { pctToBasisPoints, roundHalfUp, serviceFeeHuf } from "@/lib/money/calculator";
import { formatHuf, formatHufDelta, formatPct } from "@/lib/money/format";

describe("roundHalfUp", () => {
  it.each([
    [5, 2, 3],
    [4, 2, 2],
    [7, 3, 2],
    [8, 3, 3],
    [0, 7, 0],
    [-5, 2, -3],
    [-4, 3, -1],
    [5, -2, -3],
    [153_700, 100, 1537],
    [153_750, 100, 1538],
  ])("roundHalfUp(%i, %i) = %i", (numerator, denominator, expected) => {
    expect(roundHalfUp(numerator, denominator)).toBe(expected);
  });

  it("never returns -0 and rejects non-integers / zero denominators", () => {
    expect(Object.is(roundHalfUp(-1, 3), 0)).toBe(true);
    expect(() => roundHalfUp(1.5, 2)).toThrow(RangeError);
    expect(() => roundHalfUp(1, 0)).toThrow(RangeError);
  });
});

describe("pctToBasisPoints", () => {
  it.each([
    [10, 1000],
    [0, 0],
    [12.5, 1250],
    ["12.50", 1250],
    ["15", 1500],
    ["7.05", 705],
  ] as const)("%s → %i", (input, expected) => {
    expect(pctToBasisPoints(input)).toBe(expected);
  });

  it("rejects more than two decimals or junk", () => {
    expect(() => pctToBasisPoints("1.234")).toThrow(RangeError);
    expect(() => pctToBasisPoints("abc")).toThrow(RangeError);
  });
});

describe("serviceFeeHuf", () => {
  it("is roundHalfUp(items × pct / 100) on integers", () => {
    expect(serviceFeeHuf(15_370, 1000)).toBe(1537);
    expect(serviceFeeHuf(4000, 1250)).toBe(500);
    expect(serviceFeeHuf(1005, 1000)).toBe(101); // 100.5 → 101
    expect(serviceFeeHuf(1004, 1000)).toBe(100); // 100.4 → 100
  });

  it("is 0 when waived or 0 %, and rejects out-of-range input", () => {
    expect(serviceFeeHuf(10_000, 1000, true)).toBe(0);
    expect(serviceFeeHuf(10_000, 0)).toBe(0);
    expect(() => serviceFeeHuf(10_000, 1501)).toThrow(RangeError);
    expect(() => serviceFeeHuf(-1, 1000)).toThrow(RangeError);
  });
});

describe("formatHuf", () => {
  // hu-HU groups with a (narrow) no-break space; compare with normal spaces.
  const plain = (value: string) => value.replace(/[  ]/g, " ");

  it("formats as '4 290 Ft', grouping four-digit numbers too", () => {
    expect(plain(formatHuf(4290))).toBe("4 290 Ft");
    expect(plain(formatHuf(990))).toBe("990 Ft");
    expect(plain(formatHuf(12_990))).toBe("12 990 Ft");
    expect(plain(formatHuf(0))).toBe("0 Ft");
  });

  it("formats signed deltas and percentages", () => {
    expect(plain(formatHufDelta(300))).toBe("+300 Ft");
    expect(plain(formatHufDelta(-600))).toBe("−600 Ft");
    expect(formatHufDelta(0)).toBe("");
    expect(formatPct(1000)).toBe("10");
    expect(formatPct(1250)).toBe("12,5");
  });

  it("refuses non-integer amounts", () => {
    expect(() => formatHuf(10.5)).toThrow(RangeError);
  });
});
