/**
 * KDS view choice ("Oszlopok" / "Rendelésenként") persisted per station in
 * localStorage. Every storage access is wrapped in try/catch (private mode,
 * disabled storage, quota); the in-memory value still works for the page view.
 * Exposed as an external store for `useSyncExternalStore`.
 */
export type KdsView = "columns" | "orders";

export const DEFAULT_KDS_VIEW: KdsView = "columns";

const memory = new Map<string, KdsView>();
const listeners = new Set<() => void>();

function storageKey(station: string): string {
  return `gf-kds-view:${station}`;
}

export function isKdsView(value: unknown): value is KdsView {
  return value === "columns" || value === "orders";
}

export function readKdsView(station: string, storage: Pick<Storage, "getItem"> | null = safeStorage()): KdsView {
  const cached = memory.get(station);
  if (cached) return cached;
  let value: KdsView = DEFAULT_KDS_VIEW;
  try {
    const raw = storage?.getItem(storageKey(station));
    if (isKdsView(raw)) value = raw;
  } catch {
    value = DEFAULT_KDS_VIEW;
  }
  memory.set(station, value);
  return value;
}

export function writeKdsView(
  station: string,
  view: KdsView,
  storage: Pick<Storage, "setItem"> | null = safeStorage(),
): void {
  memory.set(station, view);
  try {
    storage?.setItem(storageKey(station), view);
  } catch {
    // Storage unavailable: keep the in-memory choice.
  }
  for (const listener of listeners) listener();
}

export function subscribeKdsView(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Test hook: forget cached choices. */
export function resetKdsViewCache(): void {
  memory.clear();
}

function safeStorage(): Storage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
