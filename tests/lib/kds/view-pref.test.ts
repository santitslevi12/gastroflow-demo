import { beforeEach, describe, expect, it, vi } from "vitest";
import { readKdsView, resetKdsViewCache, subscribeKdsView, writeKdsView } from "@/lib/kds/view-pref";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    data,
  };
}

beforeEach(() => {
  resetKdsViewCache();
});

describe("KDS view preference", () => {
  it("defaults to columns and persists the choice per station", () => {
    const storage = memoryStorage();
    expect(readKdsView("kitchen", storage)).toBe("columns");
    writeKdsView("kitchen", "orders", storage);
    expect(storage.data.get("gf-kds-view:kitchen")).toBe("orders");
    resetKdsViewCache();
    expect(readKdsView("kitchen", storage)).toBe("orders");
    expect(readKdsView("bar", storage)).toBe("columns");
  });

  it("ignores garbage values", () => {
    const storage = memoryStorage();
    storage.data.set("gf-kds-view:bar", "kanban");
    expect(readKdsView("bar", storage)).toBe("columns");
  });

  it("survives storage that throws on read and write", () => {
    const throwing = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
    };
    expect(readKdsView("kitchen", throwing)).toBe("columns");
    expect(() => writeKdsView("kitchen", "orders", throwing)).not.toThrow();
    expect(readKdsView("kitchen", throwing)).toBe("orders");
  });

  it("notifies subscribers on change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeKdsView(listener);
    writeKdsView("bar", "orders", memoryStorage());
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    writeKdsView("bar", "columns", memoryStorage());
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
