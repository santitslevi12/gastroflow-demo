import type { KdsItem } from "@/lib/kds/types";

/**
 * Detects newly fired work items between snapshots (chime + 2 s highlight).
 * The first snapshot only seeds the set, so opening the board never chimes.
 * Items this tablet fired itself ("Indítás most") are not announced.
 */
export interface NewItemTracker {
  /** Returns the ids of fired items not seen in any earlier snapshot. */
  next(items: readonly KdsItem[]): string[];
  /** Marks ids as already known (e.g. fired locally). */
  markKnown(ids: readonly string[]): void;
}

export function createNewItemTracker(): NewItemTracker {
  let seeded = false;
  const known = new Set<string>();
  return {
    next(items) {
      const fresh: string[] = [];
      for (const item of items) {
        if (item.courseStatus !== "fired") continue;
        if (!known.has(item.id)) {
          known.add(item.id);
          if (seeded) fresh.push(item.id);
        }
      }
      seeded = true;
      return fresh;
    },
    markKnown(ids) {
      for (const id of ids) known.add(id);
    },
  };
}
