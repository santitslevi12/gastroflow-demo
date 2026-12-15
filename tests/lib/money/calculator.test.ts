/** Money math (CLAUDE.md §6, §10 Money): rounding, fee, VAT summary, cash rounding, splits, quotes. */
import { describe, expect, it } from "vitest";
import {
  buildPaymentQuote,
  cashRounding,
  equalSplitExpectedOpen,
  equalSplitShares,
  itemizedAmount,
  largestRemainder,
  lineGross,
  maxItemizedQuantity,
  openHuf,
  pctToBasisPoints,
  roundHalfUp,
  serviceFeeHuf,
  vatSummary,
  type QuoteLine,
  type VatRate,
} from "@/lib/money/calculator";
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

// ---------------------------------------------------------------------------
// Phase 4B: VAT summary, fee allocation, cash rounding, split modes, quotes
// ---------------------------------------------------------------------------

/** Deterministic PRNG (mulberry32) for the property loops. */
function prng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rand: () => number, min: number, max: number): number {
  return min + Math.floor(rand() * (max - min + 1));
}

describe("line totals and open balances", () => {
  it("line gross = active qty × unit; open = gross − paid, never negative", () => {
    expect(lineGross(3, 2490)).toBe(7470);
    expect(lineGross(0, 2490)).toBe(0);
    expect(openHuf(7470, 2490)).toBe(4980);
    expect(openHuf(7470, 7470)).toBe(0);
    expect(() => openHuf(7470, 7471)).toThrow(RangeError);
  });
});

describe("largestRemainder", () => {
  it("splits exactly, leftovers to the largest remainders, ties to the lower index", () => {
    expect(largestRemainder(1350, [9270, 4225])).toEqual([927, 423]);
    expect(largestRemainder(10, [1, 1, 1])).toEqual([4, 3, 3]);
    expect(largestRemainder(2, [1, 1, 1])).toEqual([1, 1, 0]);
    expect(largestRemainder(100, [0, 5])).toEqual([0, 100]);
    expect(largestRemainder(0, [0, 0])).toEqual([0, 0]);
    expect(() => largestRemainder(1, [0, 0])).toThrow(RangeError);
  });

  it("property: parts always sum to the total and stay within floor/floor+1 of the exact share", () => {
    const rand = prng(42);
    for (let run = 0; run < 2000; run++) {
      const weights = Array.from({ length: randInt(rand, 1, 6) }, () => randInt(rand, 0, 50_000));
      if (!weights.some((weight) => weight > 0)) weights[0] = 1;
      const total = randInt(rand, 0, 200_000);
      const parts = largestRemainder(total, weights);
      const sum = weights.reduce((acc, weight) => acc + weight, 0);
      expect(parts.reduce((acc, part) => acc + part, 0)).toBe(total);
      parts.forEach((part, index) => {
        const floor = Math.floor((total * weights[index]) / sum);
        expect(part === floor || part === floor + 1).toBe(true);
      });
    }
  });
});

describe("vatSummary", () => {
  it("groups by rate (ascending) and computes net/ÁFA per group, not per line", () => {
    // Three 27% lines of 1 Ft: per-line rounding would give net 1+1+1 = 3, per group net(3) = 2.
    expect(vatSummary([{ vatRate: 27, amountHuf: 1 }, { vatRate: 27, amountHuf: 1 }, { vatRate: 27, amountHuf: 1 }], 0)).toEqual([
      { rate: 27, itemsGrossHuf: 3, serviceFeeHuf: 0, grossHuf: 3, netHuf: 2, vatHuf: 1 },
    ]);
    const groups = vatSummary([{ vatRate: 27, amountHuf: 1290 }, { vatRate: 5, amountHuf: 2490 }], 0);
    expect(groups.map((group) => group.rate)).toEqual([5, 27]);
    // 5%: 249 000 / 105 = 2371.43 → 2371; 27%: 129 000 / 127 = 1015.75 → 1016
    expect(groups[0]).toMatchObject({ grossHuf: 2490, netHuf: 2371, vatHuf: 119 });
    expect(groups[1]).toMatchObject({ grossHuf: 1290, netHuf: 1016, vatHuf: 274 });
  });

  it("includes the service fee per rate, summing exactly to the fee", () => {
    const groups = vatSummary([{ vatRate: 5, amountHuf: 1001 }, { vatRate: 27, amountHuf: 1001 }], 201);
    expect(groups.map((group) => group.serviceFeeHuf)).toEqual([101, 100]); // tie → lower rate
    expect(groups.reduce((acc, group) => acc + group.grossHuf, 0)).toBe(2002 + 201);
  });

  it("property: net + ÁFA = gross per group; Σ gross = items + fee", () => {
    const rand = prng(7);
    for (let run = 0; run < 1000; run++) {
      const lines = Array.from({ length: randInt(rand, 1, 8) }, () => ({
        vatRate: (rand() < 0.5 ? 5 : 27) as VatRate,
        amountHuf: randInt(rand, 1, 30_000),
      }));
      const items = lines.reduce((acc, line) => acc + line.amountHuf, 0);
      const fee = randInt(rand, 0, Math.floor(items * 0.15));
      const groups = vatSummary(lines, fee);
      for (const group of groups) {
        expect(group.netHuf + group.vatHuf).toBe(group.grossHuf);
        expect(group.vatHuf).toBeGreaterThanOrEqual(0);
      }
      expect(groups.reduce((acc, group) => acc + group.serviceFeeHuf, 0)).toBe(fee);
      expect(groups.reduce((acc, group) => acc + group.grossHuf, 0)).toBe(items + fee);
    }
  });
});

describe("cashRounding", () => {
  // Last digit → adjustment (CLAUDE.md §6): 1–2 down to 0, 3–4 and 6–7 to 5, 8–9 up to next 0.
  it.each([
    [12_340, 0, 12_340],
    [12_341, -1, 12_340],
    [12_342, -2, 12_340],
    [12_343, 2, 12_345],
    [12_344, 1, 12_345],
    [12_345, 0, 12_345],
    [12_346, -1, 12_345],
    [12_347, -2, 12_345],
    [12_348, 2, 12_350],
    [12_349, 1, 12_350],
  ])("%i → %i (pays %i)", (payable, delta, paid) => {
    expect(cashRounding(payable)).toBe(delta);
    expect(payable + delta).toBe(paid);
  });
});

describe("equal split", () => {
  it.each([
    [8000, 3, [2666, 2666, 2668]],
    [10_000, 4, [2500, 2500, 2500, 2500]],
    [10_001, 4, [2500, 2500, 2500, 2501]],
    [7, 3, [2, 2, 3]],
    [1, 2, [0, 1]],
    [12_345, 7, [1763, 1763, 1763, 1763, 1763, 1763, 1767]],
  ])("splits %i across %i payers deterministically, remainder to the last", (total, payers, shares) => {
    expect(equalSplitShares(total, payers)).toEqual(shares);
    expect(shares.reduce((acc, share) => acc + share, 0)).toBe(total);
  });

  it("expected open before payer k = base − (k−1)·floor(base/N)", () => {
    expect(equalSplitExpectedOpen(8000, 3, 1)).toBe(8000);
    expect(equalSplitExpectedOpen(8000, 3, 2)).toBe(5334);
    expect(equalSplitExpectedOpen(8000, 3, 3)).toBe(2668);
    expect(() => equalSplitExpectedOpen(8000, 3, 4)).toThrow(RangeError);
  });
});

describe("itemized amounts", () => {
  it("min(q × unit, open); the stepper max is ceil(open / unit)", () => {
    expect(maxItemizedQuantity(2000, 6000)).toBe(3);
    expect(maxItemizedQuantity(2000, 3334)).toBe(2); // partly paid by an equal split
    expect(itemizedAmount(2000, 3334, 1)).toBe(2000);
    expect(itemizedAmount(2000, 3334, 2)).toBe(3334);
    expect(() => itemizedAmount(2000, 3334, 3)).toThrow(RangeError);
    expect(maxItemizedQuantity(2000, 0)).toBe(0);
  });
});

function line(itemId: string, unit: number, qty: number, vat: VatRate = 5, open = unit * qty): QuoteLine {
  return { itemId, nameHu: itemId, unitPriceHuf: unit, vatRate: vat, activeQty: qty, openHuf: open };
}

describe("buildPaymentQuote", () => {
  const base = { feeBasisPoints: 1000, feeWaived: false, tipHuf: 0, method: "card" as const };

  it("full table: every open line, fee, VAT, no rounding for card", () => {
    const result = buildPaymentQuote({ ...base, lines: [line("a", 2490, 2), line("b", 1290, 1, 27)], selection: { mode: "full" } });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.quote).toMatchObject({
      itemsGrossHuf: 6270,
      serviceFeeHuf: 627,
      roundingHuf: 0,
      totalHuf: 6897,
      sessionOpenHuf: 6270,
      remainingAfterHuf: 0,
    });
  });

  it("cash applies the rounding to items + fee + tip; tip stays outside the VAT summary", () => {
    const result = buildPaymentQuote({ ...base, method: "cash", tipHuf: 500, lines: [line("a", 11_221, 1)], selection: { mode: "full" } });
    if (!result.ok) throw new Error(result.code);
    expect(result.quote.payableHuf).toBe(11_221 + 1122 + 500);
    expect(result.quote.roundingHuf).toBe(cashRounding(12_843));
    expect(result.quote.vat.reduce((acc, group) => acc + group.grossHuf, 0)).toBe(11_221 + 1122);
  });

  it("waived fee is 0", () => {
    const result = buildPaymentQuote({ ...base, feeWaived: true, lines: [line("a", 1000, 1)], selection: { mode: "full" } });
    if (!result.ok) throw new Error(result.code);
    expect(result.quote.serviceFeeHuf).toBe(0);
    expect(result.quote.totalHuf).toBe(1000);
  });

  it("items mode prices quantities and rejects too many or unknown lines", () => {
    const lines = [line("a", 2000, 3, 5, 3334), line("b", 1000, 1)];
    const ok = buildPaymentQuote({ ...base, lines, selection: { mode: "items", lines: [{ itemId: "a", quantity: 2 }] } });
    if (!ok.ok) throw new Error(ok.code);
    expect(ok.quote.itemsGrossHuf).toBe(3334);
    expect(buildPaymentQuote({ ...base, lines, selection: { mode: "items", lines: [{ itemId: "a", quantity: 3 }] } })).toEqual({
      ok: false,
      code: "invalid_selection",
    });
    expect(buildPaymentQuote({ ...base, lines, selection: { mode: "items", lines: [{ itemId: "x", quantity: 1 }] } })).toEqual({
      ok: false,
      code: "invalid_selection",
    });
  });

  it("nothing to pay when the session is settled", () => {
    expect(buildPaymentQuote({ ...base, lines: [line("a", 1000, 1, 5, 0)], selection: { mode: "full" } })).toEqual({
      ok: false,
      code: "nothing_to_pay",
    });
  });

  it("equal split detects changed lines (split_stale)", () => {
    const lines = [line("a", 2500, 2), line("b", 3000, 1, 27)];
    const selection = { mode: "equal" as const, itemIds: ["a", "b"], payers: 3, payerIndex: 2, baseTotalHuf: 8000 };
    expect(buildPaymentQuote({ ...base, lines, selection })).toEqual({ ok: false, code: "split_stale" });
  });

  it("property: an equal split over N payers settles every selected line exactly and never overpays", () => {
    const rand = prng(2026);
    for (let run = 0; run < 300; run++) {
      let lines = Array.from({ length: randInt(rand, 1, 5) }, (_, index) =>
        line(`i${index}`, randInt(rand, 100, 9000), randInt(rand, 1, 4), rand() < 0.5 ? 5 : 27),
      );
      const ids = lines.map((entry) => entry.itemId);
      const payers = randInt(rand, 2, 8);
      const baseTotal = lines.reduce((acc, entry) => acc + entry.openHuf, 0);
      const shares = equalSplitShares(baseTotal, payers);
      for (let k = 1; k <= payers; k++) {
        const result = buildPaymentQuote({
          ...base,
          lines,
          selection: { mode: "equal", itemIds: ids, payers, payerIndex: k, baseTotalHuf: baseTotal },
        });
        if (shares[k - 1] === 0) {
          expect(result.ok ? result.quote.itemsGrossHuf : 0).toBe(0);
          continue;
        }
        if (!result.ok) throw new Error(`run ${run} payer ${k}: ${result.code}`);
        expect(result.quote.itemsGrossHuf).toBe(shares[k - 1]);
        const paid = new Map(result.quote.allocations.map((allocation) => [allocation.itemId, allocation.amountHuf]));
        lines = lines.map((entry) => {
          const amount = paid.get(entry.itemId) ?? 0;
          expect(amount).toBeLessThanOrEqual(entry.openHuf);
          return { ...entry, openHuf: entry.openHuf - amount };
        });
      }
      expect(lines.every((entry) => entry.openHuf === 0)).toBe(true);
    }
  });
});
