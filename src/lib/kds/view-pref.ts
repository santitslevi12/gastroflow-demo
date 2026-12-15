/**
 * KDS view choice ("Oszlopok" / "Rendelésenként") persisted per station.
 *
 * Stored in a non-HttpOnly cookie `gf_kds_view_<station>` (not sensitive; one
 * year, SameSite=Lax, Path=/), so the server reads the same value and renders
 * the stored view on the first frame (fixes the Phase 3 one-frame "Oszlopok"
 * flash that localStorage caused). A value left in localStorage by Phase 3 is
 * migrated once. Every storage access is wrapped in try/catch; the in-memory
 * value still works for the page view. Exposed as an external store for
 * `useSyncExternalStore`.
 */
export type KdsView = "columns" | "orders";

export const DEFAULT_KDS_VIEW: KdsView = "columns";

const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

/** `document.cookie`-like access; injectable for tests. */
export interface CookieJar {
  get(): string;
  set(cookie: string): void;
}

type LegacyStorage = Pick<Storage, "getItem" | "removeItem">;

const memory = new Map<string, KdsView>();
const listeners = new Set<() => void>();

export function isKdsView(value: unknown): value is KdsView {
  return value === "columns" || value === "orders";
}

export function kdsViewCookieName(station: string): string {
  return `gf_kds_view_${station}`;
}

/** Server side: the cookie value (or nothing) → a valid view. */
export function kdsViewFromCookie(value: string | undefined): KdsView {
  return isKdsView(value) ? value : DEFAULT_KDS_VIEW;
}

export function serializeKdsViewCookie(station: string, view: KdsView, secure = false): string {
  return `${kdsViewCookieName(station)}=${view}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax${secure ? "; Secure" : ""}`;
}

function cookieValue(header: string, name: string): string | undefined {
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return rest.join("=");
  }
  return undefined;
}

function legacyKey(station: string): string {
  return `gf-kds-view:${station}`;
}

export function readKdsView(
  station: string,
  jar: CookieJar | null = documentJar(),
  legacy: LegacyStorage | null = safeLocalStorage(),
): KdsView {
  const cached = memory.get(station);
  if (cached) return cached;
  let value: KdsView = DEFAULT_KDS_VIEW;
  try {
    const raw = jar ? cookieValue(jar.get(), kdsViewCookieName(station)) : undefined;
    if (isKdsView(raw)) {
      value = raw;
    } else {
      const old = legacy?.getItem(legacyKey(station));
      if (isKdsView(old)) {
        value = old;
        jar?.set(serializeKdsViewCookie(station, old, isSecureContext()));
        legacy?.removeItem(legacyKey(station));
      }
    }
  } catch {
    value = DEFAULT_KDS_VIEW;
  }
  memory.set(station, value);
  return value;
}

export function writeKdsView(station: string, view: KdsView, jar: CookieJar | null = documentJar()): void {
  memory.set(station, view);
  try {
    jar?.set(serializeKdsViewCookie(station, view, isSecureContext()));
  } catch {
    // Cookies unavailable: keep the in-memory choice.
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

function documentJar(): CookieJar | null {
  if (typeof document === "undefined") return null;
  return {
    get: () => document.cookie,
    set: (cookie) => {
      document.cookie = cookie;
    },
  };
}

function isSecureContext(): boolean {
  return typeof window !== "undefined" && window.location.protocol === "https:";
}

function safeLocalStorage(): LegacyStorage | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}
