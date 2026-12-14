/** Debounced, non-overlapping refetch (CLAUDE.md §3.3: ≥ 300 ms, cheap, idempotent). */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRefetchScheduler, MIN_DEBOUNCE_MS } from "@/lib/realtime/refetch-scheduler";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("createRefetchScheduler", () => {
  it("collapses a burst of pings into one refetch after the debounce", async () => {
    const refetch = vi.fn(async () => {});
    const scheduler = createRefetchScheduler(refetch);
    for (let i = 0; i < 10; i++) scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS - 1);
    expect(refetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("never debounces below 300 ms", async () => {
    const refetch = vi.fn(async () => {});
    const scheduler = createRefetchScheduler(refetch, 10);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(299);
    expect(refetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(refetch).toHaveBeenCalledTimes(1);
  });

  it("does not overlap: a ping during a running refetch schedules exactly one follow-up", async () => {
    let resolve!: () => void;
    const refetch = vi.fn(() => new Promise<void>((done) => (resolve = done)));
    const scheduler = createRefetchScheduler(refetch);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    expect(refetch).toHaveBeenCalledTimes(1);

    scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    expect(refetch).toHaveBeenCalledTimes(1);

    resolve();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    expect(refetch).toHaveBeenCalledTimes(2);
    resolve();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS * 3);
    expect(refetch).toHaveBeenCalledTimes(2);
  });

  it("survives a failing refetch and stops after dispose", async () => {
    const refetch = vi.fn(async () => {
      throw new Error("offline");
    });
    const scheduler = createRefetchScheduler(refetch);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    scheduler.request();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS);
    expect(refetch).toHaveBeenCalledTimes(2);
    scheduler.request();
    scheduler.dispose();
    await vi.advanceTimersByTimeAsync(MIN_DEBOUNCE_MS * 2);
    expect(refetch).toHaveBeenCalledTimes(2);
  });
});
