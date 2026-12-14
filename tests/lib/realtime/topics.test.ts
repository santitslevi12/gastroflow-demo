import { describe, expect, it } from "vitest";
import {
  kdsTopic,
  makeSyncPayload,
  menuTopic,
  sessionTopic,
  staffTopic,
  syncPayloadSchema,
  type KdsStation,
} from "@/lib/realtime/topics";

const R = "8a0e0c3e-5b8e-4d2b-9c1f-2f3a4b5c6d7e";
const S = "1b2c3d4e-5f60-4718-8293-a4b5c6d7e8f9";

describe("realtime topics", () => {
  it("builds the fixed topic formats", () => {
    expect(staffTopic(R)).toBe(`gf:${R}:staff`);
    expect(kdsTopic(R, "kitchen")).toBe(`gf:${R}:kds:kitchen`);
    expect(kdsTopic(R, "bar")).toBe(`gf:${R}:kds:bar`);
    expect(sessionTopic(R, S)).toBe(`gf:${R}:session:${S}`);
    expect(menuTopic(R)).toBe(`gf:${R}:menu`);
  });

  it("normalizes UUID case", () => {
    expect(staffTopic(R.toUpperCase())).toBe(`gf:${R}:staff`);
  });

  it("rejects non-UUID ids (no topic injection)", () => {
    expect(() => staffTopic("demo")).toThrow();
    expect(() => menuTopic(`${R}:staff`)).toThrow();
    expect(() => sessionTopic(R, "1")).toThrow();
  });

  it("rejects unknown stations", () => {
    expect(() => kdsTopic(R, "grill" as KdsStation)).toThrow();
  });
});

describe("sync payload", () => {
  it("is exactly { type: 'sync', ts }", () => {
    expect(makeSyncPayload(1_700_000_000_000)).toEqual({ type: "sync", ts: 1_700_000_000_000 });
  });

  it("rejects payloads carrying anything else", () => {
    expect(syncPayloadSchema.safeParse({ type: "sync", ts: 1 }).success).toBe(true);
    expect(syncPayloadSchema.safeParse({ type: "sync", ts: 1, total: 4290 }).success).toBe(false);
    expect(syncPayloadSchema.safeParse({ type: "order", ts: 1 }).success).toBe(false);
    expect(syncPayloadSchema.safeParse({ type: "sync" }).success).toBe(false);
  });
});
