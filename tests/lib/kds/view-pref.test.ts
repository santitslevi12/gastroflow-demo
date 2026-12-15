import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  kdsViewCookieName,
  kdsViewFromCookie,
  readKdsView,
  resetKdsViewCache,
  serializeKdsViewCookie,
  subscribeKdsView,
  writeKdsView,
  type CookieJar,
} from "@/lib/kds/view-pref";

/** Minimal document.cookie emulation: `set` takes "name=value; attrs", `get` returns "a=1; b=2". */
function memoryJar(): CookieJar & { data: Map<string, string>; writes: string[] } {
  const data = new Map<string, string>();
  const writes: string[] = [];
  return {
    data,
    writes,
    get: () => [...data].map(([key, value]) => `${key}=${value}`).join("; "),
    set: (cookie) => {
      writes.push(cookie);
      const [pair] = cookie.split(";");
      const [key, value] = pair.split("=");
      data.set(key.trim(), value);
    },
  };
}

function legacyStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key: string) => data.get(key) ?? null,
    removeItem: (key: string) => void data.delete(key),
  };
}

beforeEach(() => {
  resetKdsViewCache();
});

describe("KDS view preference (cookie)", () => {
  it("defaults to columns and persists the choice per station in a cookie", () => {
    const jar = memoryJar();
    expect(readKdsView("kitchen", jar, null)).toBe("columns");
    writeKdsView("kitchen", "orders", jar);
    expect(jar.data.get("gf_kds_view_kitchen")).toBe("orders");
    resetKdsViewCache();
    expect(readKdsView("kitchen", jar, null)).toBe("orders");
    expect(readKdsView("bar", jar, null)).toBe("columns");
  });

  it("writes a one-year, Lax, root-path cookie", () => {
    expect(serializeKdsViewCookie("bar", "orders")).toBe("gf_kds_view_bar=orders; Path=/; Max-Age=31536000; SameSite=Lax");
    expect(serializeKdsViewCookie("bar", "orders", true)).toMatch(/; Secure$/);
  });

  it("the server reads the same cookie, so SSR renders the stored view (no first-frame flash)", () => {
    const jar = memoryJar();
    writeKdsView("bar", "orders", jar);
    expect(kdsViewFromCookie(jar.data.get(kdsViewCookieName("bar")))).toBe("orders");
    expect(kdsViewFromCookie(undefined)).toBe("columns");
    expect(kdsViewFromCookie("kanban")).toBe("columns");
  });

  it("ignores garbage cookie values", () => {
    const jar = memoryJar();
    jar.data.set("gf_kds_view_bar", "kanban");
    expect(readKdsView("bar", jar, null)).toBe("columns");
  });

  it("migrates a Phase 3 localStorage value into the cookie once", () => {
    const jar = memoryJar();
    const legacy = legacyStorage({ "gf-kds-view:kitchen": "orders" });
    expect(readKdsView("kitchen", jar, legacy)).toBe("orders");
    expect(jar.data.get("gf_kds_view_kitchen")).toBe("orders");
    expect(legacy.data.has("gf-kds-view:kitchen")).toBe(false);
  });

  it("survives cookie access that throws", () => {
    const throwing: CookieJar = {
      get: () => {
        throw new Error("SecurityError");
      },
      set: () => {
        throw new Error("SecurityError");
      },
    };
    expect(readKdsView("kitchen", throwing, null)).toBe("columns");
    expect(() => writeKdsView("kitchen", "orders", throwing)).not.toThrow();
    expect(readKdsView("kitchen", throwing, null)).toBe("orders");
  });

  it("notifies subscribers on change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeKdsView(listener);
    writeKdsView("bar", "orders", memoryJar());
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    writeKdsView("bar", "columns", memoryJar());
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
