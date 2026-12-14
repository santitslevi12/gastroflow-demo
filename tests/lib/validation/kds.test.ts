import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { transitionInputSchema, voidInputSchema } from "@/lib/validation/kds";

describe("KDS input schemas", () => {
  const itemId = randomUUID();

  it("the KDS can only move items between queued, preparing and ready", () => {
    expect(transitionInputSchema.safeParse({ itemId, toStatus: "ready", expectedVersion: 3 }).success).toBe(true);
    expect(transitionInputSchema.safeParse({ itemId, toStatus: "served", expectedVersion: 3 }).success).toBe(false);
    expect(transitionInputSchema.safeParse({ itemId, toStatus: "ready", expectedVersion: 0 }).success).toBe(false);
  });

  it("rejects unknown keys (no client-sent restaurant or staff ids)", () => {
    expect(
      transitionInputSchema.safeParse({ itemId, toStatus: "ready", expectedVersion: 1, staffId: randomUUID() }).success,
    ).toBe(false);
    expect(
      voidInputSchema.safeParse({ itemId, quantity: 1, reason: "out_of_stock", expectedVersion: null, restaurantId: "x" })
        .success,
    ).toBe(false);
  });

  it("void needs a known reason and a quantity of 1..99", () => {
    expect(voidInputSchema.safeParse({ itemId, quantity: 2, reason: "wrong_order", expectedVersion: 4 }).success).toBe(true);
    expect(voidInputSchema.safeParse({ itemId, quantity: 0, reason: "wrong_order", expectedVersion: 4 }).success).toBe(false);
    expect(voidInputSchema.safeParse({ itemId, quantity: 1, reason: "", expectedVersion: 4 }).success).toBe(false);
    expect(voidInputSchema.safeParse({ itemId, quantity: 1, expectedVersion: 4 }).success).toBe(false);
  });
});
