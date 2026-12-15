/**
 * The three worked examples from the approved Phase 4B plan (also recorded in
 * DECISIONS.md). Every intermediate integer is asserted.
 */
import { describe, expect, it } from "vitest";
import {
  allocateFee,
  buildPaymentQuote,
  cashRounding,
  equalSplitShares,
  largestRemainder,
  roundHalfUp,
  serviceFeeHuf,
  vatSummary,
  type QuoteLine,
} from "@/lib/money/calculator";

describe("(a) mixed 5% / 27% table with a 10% service fee", () => {
  const lines: QuoteLine[] = [
    { itemId: "1-gulyas", nameHu: "Gulyásleves", unitPriceHuf: 2490, vatRate: 5, activeQty: 2, openHuf: 4980 },
    { itemId: "2-rantott", nameHu: "Rántott sertésszelet", unitPriceHuf: 4290, vatRate: 5, activeQty: 1, openHuf: 4290 },
    { itemId: "3-soproni", nameHu: "Soproni 0,5 l", unitPriceHuf: 1290, vatRate: 27, activeQty: 2, openHuf: 2580 },
    { itemId: "4-unicum", nameHu: "Unicum 4 cl", unitPriceHuf: 1645, vatRate: 27, activeQty: 1, openHuf: 1645 },
  ];

  it("step by step", () => {
    // 1. group item gross
    expect(4980 + 4290).toBe(9270);
    expect(2580 + 1645).toBe(4225);
    // 2. fee = roundHalfUp(13 495 000, 10 000): q 1349, r 5000 → 1350
    expect(13_495 * 1000).toBe(13_495_000);
    expect(Math.floor(13_495_000 / 10_000)).toBe(1349);
    expect(13_495_000 - 1349 * 10_000).toBe(5000);
    expect(serviceFeeHuf(13_495, 1000)).toBe(1350);
    // 3. fee allocation
    expect(1350 * 9270).toBe(12_514_500);
    expect(13_495 * 927).toBe(12_509_865);
    expect(12_514_500 - 12_509_865).toBe(4635);
    expect(1350 * 4225).toBe(5_703_750);
    expect(13_495 * 422).toBe(5_694_890);
    expect(5_703_750 - 5_694_890).toBe(8860);
    expect(largestRemainder(1350, [9270, 4225])).toEqual([927, 423]);
    expect(allocateFee(1350, [{ rate: 5, itemsGrossHuf: 9270 }, { rate: 27, itemsGrossHuf: 4225 }])).toEqual([927, 423]);
    // 4. VAT per group
    expect(105 * 9711).toBe(1_019_655);
    expect(roundHalfUp(1_019_700, 105)).toBe(9711);
    expect(127 * 3659).toBe(464_693);
    expect(roundHalfUp(464_800, 127)).toBe(3660);
  });

  it("full quote (card)", () => {
    const result = buildPaymentQuote({
      lines,
      selection: { mode: "full" },
      feeBasisPoints: 1000,
      feeWaived: false,
      tipHuf: 0,
      method: "card",
    });
    if (!result.ok) throw new Error(result.code);
    expect(result.quote).toMatchObject({ itemsGrossHuf: 13_495, serviceFeeHuf: 1350, roundingHuf: 0, totalHuf: 14_845 });
    expect(result.quote.vat).toEqual([
      { rate: 5, itemsGrossHuf: 9270, serviceFeeHuf: 927, grossHuf: 10_197, netHuf: 9711, vatHuf: 486 },
      { rate: 27, itemsGrossHuf: 4225, serviceFeeHuf: 423, grossHuf: 4648, netHuf: 3660, vatHuf: 988 },
    ]);
    // ÁFA-összesítő bruttó = items + fee
    expect(10_197 + 4648).toBe(13_495 + 1350);
    // cash: last digit 5 → no rounding
    expect(cashRounding(14_845)).toBe(0);
  });
});

describe("(b) equal split of 8 000 Ft across 3 payers", () => {
  it("shares 2666 / 2666 / 2668 and per-line allocation for each payer", () => {
    expect(Math.floor(8000 / 3)).toBe(2666);
    expect(8000 - 3 * 2666).toBe(2);
    expect(equalSplitShares(8000, 3)).toEqual([2666, 2666, 2668]);

    let open = { A: 5000, B: 3000 };
    const lines = (): QuoteLine[] => [
      { itemId: "A", nameHu: "A", unitPriceHuf: 2500, vatRate: 5, activeQty: 2, openHuf: open.A },
      { itemId: "B", nameHu: "B", unitPriceHuf: 3000, vatRate: 27, activeQty: 1, openHuf: open.B },
    ];
    const pay = (payerIndex: number) => {
      const result = buildPaymentQuote({
        lines: lines(),
        selection: { mode: "equal", itemIds: ["A", "B"], payers: 3, payerIndex, baseTotalHuf: 8000 },
        feeBasisPoints: 1000,
        feeWaived: false,
        tipHuf: 0,
        method: "card",
      });
      if (!result.ok) throw new Error(result.code);
      const amounts = Object.fromEntries(result.quote.allocations.map((a) => [a.itemId, a.amountHuf]));
      open = { A: open.A - (amounts.A ?? 0), B: open.B - (amounts.B ?? 0) };
      return { quote: result.quote, amounts };
    };

    // Payer 1 (O = 8000)
    expect(2666 * 5000).toBe(13_330_000);
    expect(13_330_000 - 1666 * 8000).toBe(2000);
    expect(2666 * 3000).toBe(7_998_000);
    expect(7_998_000 - 999 * 8000).toBe(6000);
    const first = pay(1);
    expect(first.amounts).toEqual({ A: 1666, B: 1000 });
    expect(open).toEqual({ A: 3334, B: 2000 });
    expect(first.quote.serviceFeeHuf).toBe(267);
    expect(first.quote.vat.map((group) => group.serviceFeeHuf)).toEqual([167, 100]);

    // Payer 2 (O = 5334)
    expect(2666 * 3334).toBe(8_888_444);
    expect(5334 * 1666).toBe(8_886_444);
    expect(2666 * 2000).toBe(5_332_000);
    expect(5334 * 999).toBe(5_328_666);
    const second = pay(2);
    expect(second.amounts).toEqual({ A: 1666, B: 1000 });
    expect(open).toEqual({ A: 1668, B: 1000 });
    expect(second.quote.serviceFeeHuf).toBe(267);

    // Payer 3 (last): everything still open
    const third = pay(3);
    expect(third.amounts).toEqual({ A: 1668, B: 1000 });
    expect(third.quote.itemsGrossHuf).toBe(2668);
    expect(third.quote.serviceFeeHuf).toBe(267);
    expect(open).toEqual({ A: 0, B: 0 });

    // Fee per payment (decision D4): 801 in total vs 800 for one full-table payment.
    expect(267 * 3).toBe(801);
    expect(serviceFeeHuf(8000, 1000)).toBe(800);
  });
});

describe("(c) cash rounding of 12 343 Ft", () => {
  it("+2 Ft to 12 345, outside the VAT summary", () => {
    expect(serviceFeeHuf(11_221, 1000)).toBe(1122);
    expect(11_221 + 1122).toBe(12_343);
    expect(12_343 % 10).toBe(3);
    expect(cashRounding(12_343)).toBe(2);

    const lines: QuoteLine[] = [{ itemId: "x", nameHu: "x", unitPriceHuf: 11_221, vatRate: 5, activeQty: 1, openHuf: 11_221 }];
    const quote = (method: "cash" | "card" | "szep_card") => {
      const result = buildPaymentQuote({ lines, selection: { mode: "full" }, feeBasisPoints: 1000, feeWaived: false, tipHuf: 0, method });
      if (!result.ok) throw new Error(result.code);
      return result.quote;
    };
    expect(quote("cash")).toMatchObject({ payableHuf: 12_343, roundingHuf: 2, totalHuf: 12_345 });
    expect(quote("card")).toMatchObject({ roundingHuf: 0, totalHuf: 12_343 });
    expect(quote("szep_card")).toMatchObject({ roundingHuf: 0, totalHuf: 12_343 });
    expect(vatSummary([{ vatRate: 5, amountHuf: 11_221 }], 1122).reduce((acc, g) => acc + g.grossHuf, 0)).toBe(12_343);
  });
});
