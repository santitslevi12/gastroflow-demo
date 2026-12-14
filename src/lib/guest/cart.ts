import type { GuestMenu, GuestMenuItem, MenuAvailability } from "@/lib/guest/types";
import { ALLERGEN_CODES, type AllergenCode } from "@/lib/i18n/allergens";
import {
  ORDER_MAX_LINES,
  ORDER_MAX_QUANTITY,
  ORDER_NOTE_MAX,
  type OrderInput,
} from "@/lib/validation/guest";

/**
 * Pure cart logic for the guest menu. Prices here are a display estimate from
 * the menu the client received; the server recomputes everything (§3.6).
 */

export interface CartLine {
  key: string;
  menuItemId: string;
  quantity: number;
  optionIds: string[];
  note: string | null;
}

export type MenuIndex = Map<string, GuestMenuItem>;

/** Overlays live availability ("Elfogyott", refreshed via the menu topic) on the rendered menu. */
export function applyAvailability(menu: GuestMenu, availability: MenuAvailability): GuestMenu {
  const items = new Set(availability.unavailableItemIds);
  const options = new Set(availability.unavailableOptionIds);
  return {
    categories: menu.categories.map((category) => ({
      ...category,
      items: category.items.map((item) => ({
        ...item,
        isAvailable: !items.has(item.id),
        groups: item.groups.map((group) => ({
          ...group,
          options: group.options.map((option) => ({ ...option, isAvailable: !options.has(option.id) })),
        })),
      })),
    })),
  };
}

export function indexMenu(menu: GuestMenu): MenuIndex {
  const index: MenuIndex = new Map();
  for (const category of menu.categories) {
    for (const item of category.items) index.set(item.id, item);
  }
  return index;
}

/** Ids of groups whose selection count is outside [min, max]. */
export function invalidGroupIds(item: GuestMenuItem, optionIds: readonly string[]): string[] {
  const chosen = new Set(optionIds);
  return item.groups
    .filter((group) => {
      const count = group.options.filter((option) => chosen.has(option.id)).length;
      return count < group.minSelect || count > group.maxSelect;
    })
    .map((group) => group.id);
}

/** True when every chosen option belongs to the item, is available, and every group's min/max holds. */
export function isSelectionValid(item: GuestMenuItem, optionIds: readonly string[]): boolean {
  const known = new Map(item.groups.flatMap((group) => group.options.map((option) => [option.id, option] as const)));
  if (new Set(optionIds).size !== optionIds.length) return false;
  for (const id of optionIds) {
    const option = known.get(id);
    if (!option || !option.isAvailable) return false;
  }
  return invalidGroupIds(item, optionIds).length === 0;
}

/**
 * Toggles an option inside its group: radio behaviour when max = 1, otherwise
 * adds until max is reached.
 */
export function toggleOption(item: GuestMenuItem, optionIds: readonly string[], optionId: string): string[] {
  const group = item.groups.find((candidate) => candidate.options.some((option) => option.id === optionId));
  if (!group) return [...optionIds];
  if (optionIds.includes(optionId)) return optionIds.filter((id) => id !== optionId);
  const groupIds = new Set(group.options.map((option) => option.id));
  if (group.maxSelect === 1) return [...optionIds.filter((id) => !groupIds.has(id)), optionId];
  const inGroup = optionIds.filter((id) => groupIds.has(id)).length;
  return inGroup >= group.maxSelect ? [...optionIds] : [...optionIds, optionId];
}

export function unitPriceHuf(item: GuestMenuItem, optionIds: readonly string[]): number {
  const chosen = new Set(optionIds);
  let price = item.priceHuf;
  for (const group of item.groups) {
    for (const option of group.options) if (chosen.has(option.id)) price += option.priceDeltaHuf;
  }
  return price;
}

/** Item allergens ∪ selected options' allergens, in EU-14 order (§5.6). */
export function lineAllergens(item: GuestMenuItem, optionIds: readonly string[]): AllergenCode[] {
  const chosen = new Set(optionIds);
  const set = new Set<AllergenCode>(item.allergens);
  for (const group of item.groups) {
    for (const option of group.options) {
      if (chosen.has(option.id)) for (const code of option.allergens) set.add(code);
    }
  }
  return ALLERGEN_CODES.filter((code) => set.has(code));
}

/** An item is hidden by the allergen filter when its own allergens hit an excluded code. */
export function isHiddenByFilter(item: GuestMenuItem, excluded: ReadonlySet<AllergenCode>): boolean {
  return item.allergens.some((code) => excluded.has(code));
}

function normalizeNote(note: string | null | undefined): string | null {
  const trimmed = (note ?? "").trim().slice(0, ORDER_NOTE_MAX);
  return trimmed.length > 0 ? trimmed : null;
}

function sameConfiguration(a: Omit<CartLine, "key" | "quantity">, b: Omit<CartLine, "key" | "quantity">): boolean {
  if (a.menuItemId !== b.menuItemId || a.note !== b.note || a.optionIds.length !== b.optionIds.length) return false;
  const sortedA = [...a.optionIds].sort();
  const sortedB = [...b.optionIds].sort();
  return sortedA.every((id, index) => id === sortedB[index]);
}

/** Adds a line, merging with an identical configuration (quantity capped at 99). */
export function addLine(cart: readonly CartLine[], line: Omit<CartLine, "key">, key: string): CartLine[] {
  const candidate = { ...line, note: normalizeNote(line.note), optionIds: [...line.optionIds] };
  const existing = cart.find((current) => sameConfiguration(current, candidate));
  if (existing) {
    return cart.map((current) =>
      current.key === existing.key
        ? { ...current, quantity: Math.min(ORDER_MAX_QUANTITY, current.quantity + candidate.quantity) }
        : current,
    );
  }
  if (cart.length >= ORDER_MAX_LINES) return [...cart];
  return [...cart, { ...candidate, key, quantity: Math.min(ORDER_MAX_QUANTITY, Math.max(1, candidate.quantity)) }];
}

/** Sets a line's quantity; 0 removes the line. */
export function setLineQuantity(cart: readonly CartLine[], key: string, quantity: number): CartLine[] {
  if (quantity <= 0) return cart.filter((line) => line.key !== key);
  return cart.map((line) => (line.key === key ? { ...line, quantity: Math.min(ORDER_MAX_QUANTITY, quantity) } : line));
}

export function cartCount(cart: readonly CartLine[]): number {
  return cart.reduce((sum, line) => sum + line.quantity, 0);
}

export function cartTotalHuf(cart: readonly CartLine[], index: MenuIndex): number {
  return cart.reduce((sum, line) => {
    const item = index.get(line.menuItemId);
    return item ? sum + unitPriceHuf(item, line.optionIds) * line.quantity : sum;
  }, 0);
}

/**
 * Which coursing toggles apply (§5.3): the main-course toggle only when the
 * cart has a main and a starter is pending (in the cart or already ordered);
 * the dessert toggle only when the cart has a dessert.
 */
export function coursingToggles(
  cart: readonly CartLine[],
  index: MenuIndex,
  hasPendingStarter: boolean,
): { mainAfterStarter: boolean; dessertNow: boolean } {
  const courses = new Set(cart.map((line) => index.get(line.menuItemId)?.course));
  return {
    mainAfterStarter: courses.has("main") && (courses.has("starter") || hasPendingStarter),
    dessertNow: courses.has("dessert"),
  };
}

export function toOrderInput(
  cart: readonly CartLine[],
  idempotencyKey: string,
  flags: { mainAfterStarter: boolean; dessertNow: boolean },
): OrderInput {
  return {
    idempotencyKey,
    lines: cart.map((line) => ({
      menuItemId: line.menuItemId,
      quantity: line.quantity,
      optionIds: [...line.optionIds],
      note: line.note,
    })),
    mainAfterStarter: flags.mainAfterStarter,
    dessertNow: flags.dessertNow,
  };
}

/**
 * Restores a cart from sessionStorage: drops malformed lines and lines whose
 * item or options no longer exist on the menu.
 */
export function restoreCart(raw: unknown, index: MenuIndex): CartLine[] {
  if (!Array.isArray(raw)) return [];
  const result: CartLine[] = [];
  for (const entry of raw.slice(0, ORDER_MAX_LINES)) {
    if (typeof entry !== "object" || entry === null) continue;
    const line = entry as Partial<CartLine>;
    if (typeof line.key !== "string" || typeof line.menuItemId !== "string") continue;
    if (typeof line.quantity !== "number" || !Number.isInteger(line.quantity)) continue;
    if (line.quantity < 1 || line.quantity > ORDER_MAX_QUANTITY) continue;
    if (!Array.isArray(line.optionIds) || !line.optionIds.every((id) => typeof id === "string")) continue;
    const item = index.get(line.menuItemId);
    if (!item || !isSelectionValid(item, line.optionIds)) continue;
    result.push({
      key: line.key,
      menuItemId: line.menuItemId,
      quantity: line.quantity,
      optionIds: [...line.optionIds],
      note: normalizeNote(typeof line.note === "string" ? line.note : null),
    });
  }
  return result;
}

/** UUID v4 for idempotency keys; falls back to getRandomValues outside secure contexts. */
export function newIdempotencyKey(): string {
  const cryptoApi = globalThis.crypto;
  if (typeof cryptoApi.randomUUID === "function") return cryptoApi.randomUUID();
  const bytes = cryptoApi.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
