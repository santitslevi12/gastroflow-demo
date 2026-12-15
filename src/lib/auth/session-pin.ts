import "server-only";

import { randomInt } from "node:crypto";
import { isTrivialPin } from "@/lib/auth/pin";

/**
 * Table-session PIN (CLAUDE.md §3.5, `pin_required` mode): 4 digits from the
 * CSPRNG. Trivial PINs (`0000`, `1234`, `9876`, …) are drawn again.
 */
export function generateSessionPin(random: (max: number) => number = randomInt): string {
  for (;;) {
    const pin = String(random(10_000)).padStart(4, "0");
    if (!isTrivialPin(pin)) return pin;
  }
}
