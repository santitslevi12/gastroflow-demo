/** Waiter POS picker and the waiter input schemas (Phase 4A; CLAUDE.md §2, §3.6). */
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { GuestMenu, GuestMenuItem } from "@/lib/guest/types";
import {
  fireCourseInputSchema,
  liveSessionParamSchema,
  openTableInputSchema,
  rejectInputSchema,
  servedInputSchema,
  waiterOrderInputSchema,
} from "@/lib/validation/waiter";
import { POS_ALL, POS_POPULAR, isQuickAdd, normalizeSearch, posItems } from "@/lib/waiter/pos";

function menuItem(id: string, name: string, patch: Partial<GuestMenuItem> = {}): GuestMenuItem {
  return {
    id,
    nameHu: name,
    nameEn: null,
    descriptionHu: null,
    descriptionEn: null,
    priceHuf: 1000,
    allergens: [],
    isAvailable: true,
    imageUrl: null,
    course: "main",
    groups: [],
    ...patch,
  };
}

const menu: GuestMenu = {
  categories: [
    { id: "c1", nameHu: "Levesek", nameEn: null, course: "starter", items: [menuItem("soup", "Gulyásleves", { course: "starter" })] },
    {
      id: "c2",
      nameHu: "Főételek",
      nameEn: null,
      course: "main",
      items: [menuItem("pork", "Rántott sertésszelet"), menuItem("fish", "Fogas", { isAvailable: false })],
    },
  ],
};

describe("posItems", () => {
  it("search ignores case and accents and wins over the chip", () => {
    expect(normalizeSearch("  GULYÁS ")).toBe("gulyas");
    expect(posItems(menu, { chip: "c2", query: "gulyas", popularItemIds: [] }).map((i) => i.id)).toEqual(["soup"]);
    expect(posItems(menu, { chip: "c2", query: "SERTÉS", popularItemIds: [] }).map((i) => i.id)).toEqual(["pork"]);
  });

  it("chips: popular keeps the ranking, all lists everything, category filters", () => {
    expect(posItems(menu, { chip: POS_POPULAR, query: "", popularItemIds: ["pork", "gone", "soup"] }).map((i) => i.id)).toEqual([
      "pork",
      "soup",
    ]);
    expect(posItems(menu, { chip: POS_ALL, query: "", popularItemIds: [] })).toHaveLength(3);
    expect(posItems(menu, { chip: "c1", query: "", popularItemIds: [] }).map((i) => i.id)).toEqual(["soup"]);
    expect(posItems(menu, { chip: "missing", query: "", popularItemIds: [] })).toEqual([]);
  });

  it("quick add only for available items without modifier groups", () => {
    expect(isQuickAdd(menuItem("a", "A"))).toBe(true);
    expect(isQuickAdd(menuItem("a", "A", { isAvailable: false }))).toBe(false);
    expect(
      isQuickAdd(menuItem("a", "A", { groups: [{ id: "g", nameHu: "G", nameEn: null, minSelect: 0, maxSelect: 1, options: [] }] })),
    ).toBe(false);
  });
});

describe("waiter input schemas", () => {
  const id = randomUUID();

  it("accept well-formed input", () => {
    expect(openTableInputSchema.safeParse({ tableId: id, qrOrderingEnabled: true }).success).toBe(true);
    expect(rejectInputSchema.safeParse({ orderId: id, reason: "wrong_table" }).success).toBe(true);
    expect(fireCourseInputSchema.safeParse({ tableSessionId: id, course: "dessert" }).success).toBe(true);
    expect(servedInputSchema.safeParse({ itemId: id, served: true, expectedVersion: 3 }).success).toBe(true);
    expect(liveSessionParamSchema.safeParse(null).success).toBe(true);
  });

  it("reject unknown keys, bad ids, bad reasons and courses", () => {
    expect(openTableInputSchema.safeParse({ tableId: id, qrOrderingEnabled: true, restaurantId: id }).success).toBe(false);
    expect(openTableInputSchema.safeParse({ tableId: "1", qrOrderingEnabled: true }).success).toBe(false);
    expect(rejectInputSchema.safeParse({ orderId: id }).success).toBe(false);
    expect(rejectInputSchema.safeParse({ orderId: id, reason: "free text" }).success).toBe(false);
    expect(fireCourseInputSchema.safeParse({ tableSessionId: id, course: "starter" }).success).toBe(false);
    expect(servedInputSchema.safeParse({ itemId: id, served: true, expectedVersion: 0 }).success).toBe(false);
    expect(liveSessionParamSchema.safeParse("not-a-uuid").success).toBe(false);
  });

  it("waiter orders carry no prices or tenant ids", () => {
    const order = {
      idempotencyKey: randomUUID(),
      lines: [{ menuItemId: id, quantity: 1, optionIds: [], note: null }],
      mainAfterStarter: true,
      dessertNow: false,
    };
    expect(waiterOrderInputSchema.safeParse({ tableSessionId: id, order }).success).toBe(true);
    expect(waiterOrderInputSchema.safeParse({ tableSessionId: id, order, staffId: id }).success).toBe(false);
    expect(waiterOrderInputSchema.safeParse({ tableSessionId: id, order: { ...order, totalHuf: 1 } }).success).toBe(false);
  });
});
