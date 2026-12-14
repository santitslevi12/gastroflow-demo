import { describe, expect, it } from "vitest";
import { elapsedMs, formatElapsed, urgencyOf } from "@/lib/kds/timing";

const T0 = Date.parse("2026-12-14T18:00:00.000Z");

describe("elapsedMs", () => {
  it("runs from fired_at on the server clock (offset applied)", () => {
    const item = { firedAt: new Date(T0).toISOString(), readyAt: null, itemStatus: "queued" as const };
    expect(elapsedMs(item, T0 + 65_000, 0)).toBe(65_000);
    // Device clock 30 s behind the server.
    expect(elapsedMs(item, T0 + 35_000, 30_000)).toBe(65_000);
  });

  it("freezes ready items at ready_at", () => {
    const item = {
      firedAt: new Date(T0).toISOString(),
      readyAt: new Date(T0 + 7 * 60_000).toISOString(),
      itemStatus: "ready" as const,
    };
    expect(elapsedMs(item, T0 + 60 * 60_000, 0)).toBe(7 * 60_000);
  });

  it("is 0 without fired_at and never negative", () => {
    expect(elapsedMs({ firedAt: null, readyAt: null, itemStatus: "queued" }, T0, 0)).toBe(0);
    expect(elapsedMs({ firedAt: new Date(T0).toISOString(), readyAt: null, itemStatus: "queued" }, T0 - 5_000, 0)).toBe(0);
  });
});

describe("formatElapsed", () => {
  it.each([
    [0, "00:00"],
    [999, "00:00"],
    [61_000, "01:01"],
    [59 * 60_000 + 59_000, "59:59"],
    [60 * 60_000, "1:00:00"],
    [2 * 3_600_000 + 5 * 60_000 + 9_000, "2:05:09"],
  ])("%i ms → %s", (ms, expected) => {
    expect(formatElapsed(ms)).toBe(expected);
  });
});

describe("urgencyOf (warn 15, late 25)", () => {
  it.each([
    [0, "ok"],
    [15 * 60_000 - 1, "ok"],
    [15 * 60_000, "warn"],
    [25 * 60_000 - 1, "warn"],
    [25 * 60_000, "late"],
    [90 * 60_000, "late"],
  ] as const)("%i ms → %s", (ms, expected) => {
    expect(urgencyOf(ms, 15, 25)).toBe(expected);
  });
});
