/**
 * reserve_rate_limit_attempt / release_rate_limit_attempt (migration 0002,
 * CLAUDE.md §3.7): failure-only buckets. A full bucket refuses without
 * incrementing, release gives back exactly one slot and never deletes or
 * resets the bucket, both are atomic and validate their arguments.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { anonClient, connectDb, secretClient } from "../helpers/supabase";

const sql = connectDb();
const client = secretClient();
const keys: string[] = [];

function newKey(): string {
  const key = `test:frl:${randomUUID()}`;
  keys.push(key);
  return key;
}

async function reserve(key: string, max: number, windowSeconds = 300): Promise<boolean> {
  const { data, error } = await client.rpc("reserve_rate_limit_attempt", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error(error.message);
  return data as boolean;
}

async function release(key: string, windowSeconds = 300): Promise<void> {
  const { error } = await client.rpc("release_rate_limit_attempt", { p_key: key, p_window_seconds: windowSeconds });
  if (error) throw new Error(error.message);
}

async function attempts(key: string): Promise<number | null> {
  const rows = await sql<{ attempts: number }[]>`select attempts from public.rate_limits where bucket_key = ${key}`;
  return rows.length === 0 ? null : rows[0].attempts;
}

afterAll(async () => {
  if (keys.length > 0) await sql`delete from public.rate_limits where bucket_key in ${sql(keys)}`;
  await sql.end({ timeout: 5 });
});

describe("reserve_rate_limit_attempt", () => {
  it("allows up to p_max slots, then refuses without incrementing", async () => {
    const key = newKey();
    const results: boolean[] = [];
    for (let i = 0; i < 6; i++) results.push(await reserve(key, 3));
    expect(results).toEqual([true, true, true, false, false, false]);
    expect(await attempts(key)).toBe(3);
  });

  it("restarts an expired window", async () => {
    const key = newKey();
    expect(await reserve(key, 1, 1)).toBe(true);
    expect(await reserve(key, 1, 1)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await reserve(key, 1, 1)).toBe(true);
    expect(await attempts(key)).toBe(1);
  });

  it("never exceeds p_max under concurrent reservations", async () => {
    const key = newKey();
    const results = await Promise.all(Array.from({ length: 12 }, () => reserve(key, 5)));
    expect(results.filter(Boolean)).toHaveLength(5);
    expect(await attempts(key)).toBe(5);
  });

  it.each([
    { p_key: "", p_max: 5, p_window_seconds: 60 },
    { p_key: "x".repeat(201), p_max: 5, p_window_seconds: 60 },
    { p_key: "k", p_max: 0, p_window_seconds: 60 },
    { p_key: "k", p_max: 5, p_window_seconds: 0 },
    { p_key: "k", p_max: 5, p_window_seconds: 86_401 },
  ])("rejects invalid arguments %o", async (args) => {
    const { error } = await client.rpc("reserve_rate_limit_attempt", args);
    expect(error?.message).toContain("GF_INVALID_INPUT");
  });
});

describe("release_rate_limit_attempt", () => {
  it("gives back exactly one slot and keeps earlier ones", async () => {
    const key = newKey();
    await reserve(key, 5);
    await reserve(key, 5);
    await reserve(key, 5);
    await release(key);
    expect(await attempts(key)).toBe(2);
  });

  it("never goes below zero and never deletes the bucket", async () => {
    const key = newKey();
    await reserve(key, 5);
    await release(key);
    await release(key);
    expect(await attempts(key)).toBe(0);
  });

  it("does nothing for a missing bucket or an expired window", async () => {
    const missing = newKey();
    await release(missing);
    expect(await attempts(missing)).toBeNull();

    const key = newKey();
    await reserve(key, 5);
    await reserve(key, 5);
    await sql`update public.rate_limits set window_start = now() - interval '10 minutes' where bucket_key = ${key}`;
    await release(key, 300);
    expect(await attempts(key)).toBe(2);
  });

  it.each([
    { p_key: "", p_window_seconds: 60 },
    { p_key: "k", p_window_seconds: 0 },
  ])("rejects invalid arguments %o", async (args) => {
    const { error } = await client.rpc("release_rate_limit_attempt", args);
    expect(error?.message).toContain("GF_INVALID_INPUT");
  });
});

describe("publishable key", () => {
  it("cannot reserve or release slots", async () => {
    const anon = anonClient();
    const key = newKey();
    await reserve(key, 5);
    const reserved = await anon.rpc("reserve_rate_limit_attempt", { p_key: key, p_max: 5, p_window_seconds: 60 });
    expect(reserved.error).not.toBeNull();
    const released = await anon.rpc("release_rate_limit_attempt", { p_key: key, p_window_seconds: 60 });
    expect(released.error).not.toBeNull();
    expect(await attempts(key)).toBe(1);
  });
});
