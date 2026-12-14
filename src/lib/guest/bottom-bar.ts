/**
 * Which drawer entry the guest bottom bar shows (CLAUDE.md §3.5).
 *
 * A joined guest must always be able to reach "Asztal rendelései", also with
 * an empty cart: a second device at the table sees the shared orders without
 * ordering anything. The cart button wins only while the cart has items.
 */
export type BottomBarEntry =
  /** Primary "Kosár · N tétel · total" button; opens the cart tab. */
  | { kind: "cart" }
  /** "Asztal rendelései · N" (N omitted when 0); opens the table tab. */
  | { kind: "table"; orderCount: number }
  /** Plain "Kosár" for an empty cart at a table with no orders yet. */
  | { kind: "empty_cart" };

export interface BottomBarInput {
  joined: boolean;
  canOrder: boolean;
  cartCount: number;
  tableOrderCount: number;
}

/** null → no bottom bar (not joined: no calls, no shared orders). */
export function bottomBarEntry(input: BottomBarInput): BottomBarEntry | null {
  if (!input.joined) return null;
  if (input.canOrder && input.cartCount > 0) return { kind: "cart" };
  if (input.tableOrderCount > 0 || !input.canOrder) return { kind: "table", orderCount: input.tableOrderCount };
  return { kind: "empty_cart" };
}
