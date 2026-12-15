import type { GuestMenu, GuestMenuItem } from "@/lib/guest/types";

/**
 * Pure picker logic for the waiter POS ("Új tétel felvétele"). A search query
 * wins over the chip filter; matching ignores case and Hungarian accents.
 */

export const POS_POPULAR = "__popular__";
export const POS_ALL = "__all__";

export function normalizeSearch(value: string): string {
  return value.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase().trim();
}

export function posItems(
  menu: GuestMenu,
  filter: { chip: string; query: string; popularItemIds: readonly string[] },
): GuestMenuItem[] {
  const all = menu.categories.flatMap((category) => category.items);
  const query = normalizeSearch(filter.query);
  if (query.length > 0) {
    return all.filter((item) => normalizeSearch(item.nameHu).includes(query));
  }
  if (filter.chip === POS_POPULAR) {
    const byId = new Map(all.map((item) => [item.id, item]));
    return filter.popularItemIds.map((id) => byId.get(id)).filter((item): item is GuestMenuItem => item !== undefined);
  }
  if (filter.chip === POS_ALL) return all;
  return menu.categories.find((category) => category.id === filter.chip)?.items ?? [];
}

/**
 * True when one tap may add the item straight to the cart: available and
 * without modifier groups (anything with choices opens the item sheet).
 */
export function isQuickAdd(item: GuestMenuItem): boolean {
  return item.isAvailable && item.groups.length === 0;
}
