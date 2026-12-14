/** Pure guest cart logic: modifiers, prices, allergens, coursing toggles, restore, status labels. */
import { describe, expect, it } from "vitest";
import {
  addLine,
  applyAvailability,
  cartCount,
  cartTotalHuf,
  coursingToggles,
  indexMenu,
  invalidGroupIds,
  isHiddenByFilter,
  isSelectionValid,
  lineAllergens,
  newIdempotencyKey,
  restoreCart,
  setLineQuantity,
  toggleOption,
  toOrderInput,
  unitPriceHuf,
} from "@/lib/guest/cart";
import { guestItemStatus } from "@/lib/guest/status";
import type { GuestMenu, GuestMenuItem } from "@/lib/guest/types";
import { orderInputSchema } from "@/lib/validation/guest";

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function item(n: number, overrides: Partial<GuestMenuItem>): GuestMenuItem {
  return {
    id: id(n),
    nameHu: `Tétel ${n}`,
    nameEn: null,
    descriptionHu: null,
    descriptionEn: null,
    priceHuf: 1000,
    allergens: [],
    isAvailable: true,
    imageUrl: null,
    course: "main",
    groups: [],
    ...overrides,
  };
}

const pork = item(1, {
  priceHuf: 4000,
  allergens: ["gluten", "eggs"],
  groups: [
    {
      id: id(10),
      nameHu: "Köret",
      nameEn: null,
      minSelect: 1,
      maxSelect: 1,
      options: [
        { id: id(11), labelHu: "Hasáb", labelEn: null, priceDeltaHuf: 0, allergens: [], isAvailable: true },
        { id: id(12), labelHu: "Saláta", labelEn: null, priceDeltaHuf: 300, allergens: ["mustard"], isAvailable: true },
        { id: id(13), labelHu: "Rizs", labelEn: null, priceDeltaHuf: 0, allergens: [], isAvailable: false },
      ],
    },
    {
      id: id(20),
      nameHu: "Mártás",
      nameEn: null,
      minSelect: 0,
      maxSelect: 2,
      options: [
        { id: id(21), labelHu: "Tartár", labelEn: null, priceDeltaHuf: 450, allergens: ["eggs"], isAvailable: true },
        { id: id(22), labelHu: "Bors", labelEn: null, priceDeltaHuf: 500, allergens: ["milk"], isAvailable: true },
        { id: id(23), labelHu: "Fokhagyma", labelEn: null, priceDeltaHuf: 200, allergens: [], isAvailable: true },
      ],
    },
  ],
});
const soup = item(2, { course: "starter", priceHuf: 2000, allergens: ["celery"] });
const cake = item(3, { course: "dessert", priceHuf: 1500 });

const menu: GuestMenu = {
  categories: [
    { id: id(100), nameHu: "Előételek", nameEn: null, course: "starter", items: [soup] },
    { id: id(101), nameHu: "Főételek", nameEn: null, course: "main", items: [pork] },
    { id: id(102), nameHu: "Desszertek", nameEn: null, course: "dessert", items: [cake] },
  ],
};
const index = indexMenu(menu);

describe("modifier selection", () => {
  it("validates min/max per group, availability and ownership", () => {
    expect(invalidGroupIds(pork, [])).toEqual([id(10)]);
    expect(isSelectionValid(pork, [id(11)])).toBe(true);
    expect(isSelectionValid(pork, [id(11), id(21), id(22)])).toBe(true);
    expect(isSelectionValid(pork, [id(11), id(21), id(22), id(23)])).toBe(false);
    expect(isSelectionValid(pork, [id(13)])).toBe(false);
    expect(isSelectionValid(pork, [id(11), id(99)])).toBe(false);
    expect(isSelectionValid(pork, [id(11), id(11)])).toBe(false);
  });

  it("toggles radio-style for max 1 and stops at max for multi groups", () => {
    expect(toggleOption(pork, [id(11)], id(12))).toEqual([id(12)]);
    expect(toggleOption(pork, [id(12)], id(12))).toEqual([]);
    expect(toggleOption(pork, [id(21), id(22)], id(23))).toEqual([id(21), id(22)]);
    expect(toggleOption(pork, [id(21)], id(22))).toEqual([id(21), id(22)]);
  });

  it("prices base + deltas and merges allergens in EU-14 order", () => {
    expect(unitPriceHuf(pork, [id(12), id(21)])).toBe(4750);
    expect(lineAllergens(pork, [id(12), id(22)])).toEqual(["gluten", "eggs", "milk", "mustard"]);
  });
});

describe("cart lines", () => {
  it("merges identical configurations and caps quantity at 99", () => {
    let cart = addLine([], { menuItemId: pork.id, quantity: 2, optionIds: [id(11)], note: "  " }, "a");
    cart = addLine(cart, { menuItemId: pork.id, quantity: 98, optionIds: [id(11)], note: null }, "b");
    expect(cart).toEqual([{ key: "a", menuItemId: pork.id, quantity: 99, optionIds: [id(11)], note: null }]);
    cart = addLine(cart, { menuItemId: pork.id, quantity: 1, optionIds: [id(12)], note: null }, "c");
    expect(cart).toHaveLength(2);
    expect(cartCount(cart)).toBe(100);
    expect(cartTotalHuf(cart, index)).toBe(99 * 4000 + 4300);
  });

  it("sets quantities and removes at 0", () => {
    const cart = addLine([], { menuItemId: soup.id, quantity: 1, optionIds: [], note: null }, "a");
    expect(setLineQuantity(cart, "a", 3)[0].quantity).toBe(3);
    expect(setLineQuantity(cart, "a", 0)).toEqual([]);
  });

  it("builds an order payload with ids only (passes the strict schema)", () => {
    const cart = addLine([], { menuItemId: pork.id, quantity: 1, optionIds: [id(11)], note: "x" }, "a");
    const input = toOrderInput(cart, newIdempotencyKey(), { mainAfterStarter: true, dessertNow: false });
    expect(orderInputSchema.safeParse(input).success).toBe(true);
    expect(Object.keys(input.lines[0]).sort()).toEqual(["menuItemId", "note", "optionIds", "quantity"]);
  });

  it("restores only well-formed lines whose item and options still exist", () => {
    const restored = restoreCart(
      [
        { key: "ok", menuItemId: soup.id, quantity: 2, optionIds: [], note: "n" },
        { key: "gone", menuItemId: id(999), quantity: 1, optionIds: [], note: null },
        { key: "bad-qty", menuItemId: soup.id, quantity: 0, optionIds: [], note: null },
        { key: "bad-opt", menuItemId: pork.id, quantity: 1, optionIds: [id(13)], note: null },
        "junk",
        null,
      ],
      index,
    );
    expect(restored.map((line) => line.key)).toEqual(["ok"]);
    expect(restoreCart("nope", index)).toEqual([]);
  });

  it("generates UUID v4 idempotency keys", () => {
    const key = newIdempotencyKey();
    expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(newIdempotencyKey()).not.toBe(key);
  });
});

describe("coursing toggles (§5.3)", () => {
  const line = (menuItemId: string) => ({ key: menuItemId, menuItemId, quantity: 1, optionIds: [], note: null });

  it("shows the main toggle only with a main and a pending starter", () => {
    expect(coursingToggles([line(pork.id)], index, false)).toEqual({ mainAfterStarter: false, dessertNow: false });
    expect(coursingToggles([line(pork.id), line(soup.id)], index, false).mainAfterStarter).toBe(true);
    expect(coursingToggles([line(pork.id)], index, true).mainAfterStarter).toBe(true);
    expect(coursingToggles([line(soup.id)], index, true).mainAfterStarter).toBe(false);
  });

  it("shows the dessert toggle only with a dessert in the cart", () => {
    expect(coursingToggles([line(cake.id)], index, false).dessertNow).toBe(true);
    expect(coursingToggles([line(soup.id)], index, false).dessertNow).toBe(false);
  });
});

describe("availability and allergen filter", () => {
  it("overlays live availability", () => {
    const live = indexMenu(applyAvailability(menu, { unavailableItemIds: [soup.id], unavailableOptionIds: [id(11)] }));
    expect(live.get(soup.id)!.isAvailable).toBe(false);
    expect(live.get(pork.id)!.groups[0].options.map((option) => option.isAvailable)).toEqual([false, true, true]);
  });

  it("hides items whose own allergens are excluded", () => {
    expect(isHiddenByFilter(pork, new Set(["eggs"]))).toBe(true);
    expect(isHiddenByFilter(pork, new Set(["mustard"]))).toBe(false);
  });
});

describe("guest item status", () => {
  it.each([
    ["rejected", "queued", "fired", "rejected"],
    ["pending_approval", "queued", "fired", "pending_approval"],
    ["pending_approval", "cancelled", "fired", "cancelled"],
    ["active", "queued", "held", "held"],
    ["active", "queued", "fired", "queued"],
    ["active", "preparing", "fired", "preparing"],
    ["active", "ready", "fired", "ready"],
    ["completed", "served", "fired", "served"],
  ] as const)("order %s / item %s / %s → %s", (orderStatus, itemStatus, courseStatus, expected) => {
    expect(guestItemStatus(orderStatus, { itemStatus, courseStatus })).toBe(expected);
  });
});
