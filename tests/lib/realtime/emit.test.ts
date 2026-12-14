/**
 * emitSync against the dev Supabase project (CLAUDE.md §3.3): a publishable-key
 * subscriber on a public channel receives exactly the sync payload. Requires
 * Realtime "Allow public access" (DECISIONS.md, Phase 2).
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it, vi } from "vitest";
import { emitSync } from "@/lib/realtime/emit";
import { SYNC_EVENT, sessionTopic } from "@/lib/realtime/topics";
import { anonClient } from "../../helpers/supabase";

const anon = anonClient();

afterAll(async () => {
  await anon.removeAllChannels();
});

function subscribe(topic: string) {
  const received: unknown[] = [];
  const ready = new Promise<void>((resolve, reject) => {
    anon
      .channel(topic)
      .on("broadcast", { event: SYNC_EVENT }, (message) => received.push(message.payload))
      .subscribe((status) => {
        if (status === "SUBSCRIBED") resolve();
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") reject(new Error(status));
      });
  });
  return { received, ready };
}

describe("emitSync", () => {
  it("delivers { type: 'sync', ts } to a publishable-key subscriber on a public channel", async () => {
    const topic = sessionTopic(randomUUID(), randomUUID());
    const { received, ready } = subscribe(topic);
    await ready;

    const before = Date.now();
    await emitSync([topic]);
    await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 10_000, interval: 100 });

    const payload = received[0] as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(["ts", "type"]);
    expect(payload.type).toBe("sync");
    expect(payload.ts).toBeGreaterThanOrEqual(before - 5_000);
  });

  it("de-duplicates topics and does nothing for an empty list", async () => {
    const topic = sessionTopic(randomUUID(), randomUUID());
    const { received, ready } = subscribe(topic);
    await ready;

    await emitSync([]);
    await emitSync([topic, topic]);
    await vi.waitFor(() => expect(received.length).toBe(1), { timeout: 10_000, interval: 100 });
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(received.length).toBe(1);
  });

  it("logs a failure with the topic name and never throws", async () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network down"));
    try {
      const topic = sessionTopic(randomUUID(), randomUUID());
      await expect(emitSync([topic])).resolves.toBeUndefined();
      expect(spy).toHaveBeenCalledTimes(1);
      const message = String(spy.mock.calls[0][0]);
      expect(message).toContain(topic);
      expect(message).not.toContain('"sync"');
    } finally {
      fetchSpy.mockRestore();
      spy.mockRestore();
    }
  });
});
