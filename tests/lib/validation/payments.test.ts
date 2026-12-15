/** Payment input schemas (strict; no client amounts) and the Phase 4B UI strings that carry rules. */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { hu } from "@/lib/i18n/hu";
import { createPaymentInputSchema, quoteRequestSchema, refundInputSchema } from "@/lib/validation/payments";

const base = { tableSessionId: randomUUID(), selection: { mode: "full" }, method: "cash", feeWaived: false, tipHuf: 0 };

describe("payment schemas", () => {
  it("accept the three selection modes", () => {
    expect(quoteRequestSchema.safeParse(base).success).toBe(true);
    expect(
      quoteRequestSchema.safeParse({ ...base, selection: { mode: "items", lines: [{ itemId: randomUUID(), quantity: 2 }] } }).success,
    ).toBe(true);
    expect(
      quoteRequestSchema.safeParse({
        ...base,
        selection: { mode: "equal", itemIds: [randomUUID()], payers: 3, payerIndex: 1, baseTotalHuf: 8000 },
      }).success,
    ).toBe(true);
  });

  it("reject amounts, unknown keys and out-of-range values", () => {
    for (const bad of [
      { ...base, totalHuf: 1 },
      { ...base, selection: { mode: "full", amountHuf: 5 } },
      { ...base, selection: { mode: "items", lines: [{ itemId: randomUUID(), quantity: 1, amountHuf: 1 }] } },
      { ...base, selection: { mode: "equal", itemIds: [randomUUID()], payers: 1, payerIndex: 1, baseTotalHuf: 1 } },
      { ...base, selection: { mode: "equal", itemIds: [randomUUID()], payers: 21, payerIndex: 1, baseTotalHuf: 1 } },
      { ...base, method: "voucher" },
      { ...base, tipHuf: 1_000_000 },
      { ...base, tipHuf: 1.5 },
    ]) {
      expect(quoteRequestSchema.safeParse(bad).success).toBe(false);
    }
    expect(createPaymentInputSchema.safeParse({ ...base, idempotencyKey: "short", expectedTotalHuf: 1 }).success).toBe(false);
    expect(createPaymentInputSchema.safeParse({ ...base, idempotencyKey: randomUUID(), expectedTotalHuf: 1 }).success).toBe(true);
    expect(refundInputSchema.safeParse({ paymentId: randomUUID(), reason: "other" }).success).toBe(true);
    expect(refundInputSchema.safeParse({ paymentId: randomUUID(), reason: "free text" }).success).toBe(false);
  });
});

describe("UI strings", () => {
  it("the Átültetés dialog carries the QR board reminder", () => {
    expect(hu.waiter.transfer.qrDialogReminder).toBe("Vidd át a QR-táblát.");
  });

  it("uses the glossary terms for payment", () => {
    expect(hu.waiter.checkout.modes).toEqual({ full: "Teljes asztal", items: "Tételenkénti fizetés", equal: "Egyenlő osztás" });
    expect(hu.waiter.methods).toEqual({ cash: "Készpénz", card: "Bankkártya", szep_card: "SZÉP-kártya" });
    expect(hu.handover.vatColumns).toEqual({ rate: "Kulcs", net: "Nettó", vat: "ÁFA", gross: "Bruttó" });
    expect(hu.handover.title).toBe("Pénztári átadólap");
    expect(hu.handover.subtitle).toBe("Fizetési összesítő");
  });
});
