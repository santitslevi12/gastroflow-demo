/**
 * Regression (Phase 2 manual test): a second device at the table, joined but
 * with an empty cart, must reach "Asztal rendelései" without ordering first.
 */
import { describe, expect, it } from "vitest";
import { bottomBarEntry } from "@/lib/guest/bottom-bar";

const base = { joined: true, canOrder: true, cartCount: 0, tableOrderCount: 0 };

describe("bottomBarEntry", () => {
  it("joined guest with an empty cart and existing table orders → table entry with the order count", () => {
    expect(bottomBarEntry({ ...base, tableOrderCount: 2 })).toEqual({ kind: "table", orderCount: 2 });
  });

  it("cart with items → cart button (the table tab stays reachable inside the drawer)", () => {
    expect(bottomBarEntry({ ...base, cartCount: 3, tableOrderCount: 2 })).toEqual({ kind: "cart" });
  });

  it("empty cart, no orders yet → plain cart entry; the bar (and waiter call) is still shown", () => {
    expect(bottomBarEntry(base)).toEqual({ kind: "empty_cart" });
  });

  it("joined but ordering blocked (paying) → table entry, even with leftover cart items", () => {
    expect(bottomBarEntry({ ...base, canOrder: false, cartCount: 2 })).toEqual({ kind: "table", orderCount: 0 });
    expect(bottomBarEntry({ ...base, canOrder: false, tableOrderCount: 4 })).toEqual({ kind: "table", orderCount: 4 });
  });

  it("not joined → no bar", () => {
    expect(bottomBarEntry({ ...base, joined: false, tableOrderCount: 5 })).toBeNull();
  });
});
