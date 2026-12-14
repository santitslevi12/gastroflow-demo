import type { CartLine } from "@/lib/guest/cart";

/**
 * Per-table cart persisted in sessionStorage (survives reloads in the same
 * tab), exposed as an external store for `useSyncExternalStore`, so the server
 * render and hydration both start from the empty cart.
 *
 * `lines` read back from storage are untrusted; callers sanitize them against
 * the current menu with `restoreCart`. `pendingKey` is the idempotency key of
 * an unconfirmed submit, reused on retry until the cart changes.
 */
export interface StoredCart {
  lines: unknown[];
  pendingKey: string | null;
}

export const EMPTY_CART: StoredCart = Object.freeze({ lines: [], pendingKey: null }) as StoredCart;

const cache = new Map<string, StoredCart>();
const listeners = new Map<string, Set<() => void>>();

function storageKey(tableKey: string): string {
  return `gf-cart:${tableKey}`;
}

export function readCart(tableKey: string): StoredCart {
  if (typeof window === "undefined") return EMPTY_CART;
  const cached = cache.get(tableKey);
  if (cached) return cached;
  let value: StoredCart = EMPTY_CART;
  try {
    const raw = window.sessionStorage.getItem(storageKey(tableKey));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredCart>;
      value = {
        lines: Array.isArray(parsed.lines) ? parsed.lines : [],
        pendingKey: typeof parsed.pendingKey === "string" ? parsed.pendingKey : null,
      };
    }
  } catch {
    value = EMPTY_CART;
  }
  cache.set(tableKey, value);
  return value;
}

export function writeCart(tableKey: string, next: { lines: CartLine[]; pendingKey: string | null }): void {
  const value: StoredCart = { lines: next.lines, pendingKey: next.pendingKey };
  cache.set(tableKey, value);
  try {
    window.sessionStorage.setItem(storageKey(tableKey), JSON.stringify(value));
  } catch {
    // Private mode / quota: the in-memory cart still works for this page view.
  }
  for (const listener of listeners.get(tableKey) ?? []) listener();
}

export function subscribeCart(tableKey: string, listener: () => void): () => void {
  const set = listeners.get(tableKey) ?? new Set<() => void>();
  set.add(listener);
  listeners.set(tableKey, set);
  return () => {
    set.delete(listener);
  };
}

export function serverCart(): StoredCart {
  return EMPTY_CART;
}
