/**
 * check_rate_limit(p_key, p_max, p_window_seconds) via the secret key
 * (CLAUDE.md §3.7): counts attempts atomically, blocks over the limit,
 * restarts after the window, rejects bad arguments.
 */
import { randomUUID } from "node:crypto";
import { afterAll, describe, expect, it } from "vitest";
import { connectDb, secretClient } from "../helpers/supabase";

const sql = connectDb();
const client = secretClient();
const keys: string[] = [];

function newKey(): string {
  const key = `test:rl:${randomUUID()}`;
  keys.push(key);
  return key;
}

async function check(key: string, max: number, windowSeconds: number): Promise<boolean> {
  const { data, error } = await client.rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error(error.message);
  return data as boolean;
}

afterAll(async () => {
  if (keys.length > 0) await sql`delete from public.rate_limits where bucket_key in ${sql(keys)}`;
  await sql.end({ timeout: 5 });
});

describe("check_rate_limit", () => {
  it("allows up to p_max attempts, then blocks", async () => {
    const key = newKey();
    const results: boolean[] = [];
    for (let i = 0; i < 5; i++) results.push(await check(key, 3, 300));
    expect(results).toEqual([true, true, true, false, false]);
  });

  it("restarts the window after it expires", async () => {
    const key = newKey();
    expect(await check(key, 1, 1)).toBe(true);
    expect(await check(key, 1, 1)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 1_500));
    expect(await check(key, 1, 1)).toBe(true);
  });

  it("is atomic under concurrent attempts", async () => {
    const key = newKey();
    const results = await Promise.all(Array.from({ length: 10 }, () => check(key, 5, 300)));
    expect(results.filter(Boolean)).toHaveLength(5);
    const [row] = await sql<{ attempts: number }[]>`
      select attempts from public.rate_limits where bucket_key = ${key}
    `;
    expect(row.attempts).toBe(10);
  });

  it("keeps buckets independent", async () => {
    const a = newKey();
    const b = newKey();
    expect(await check(a, 1, 300)).toBe(true);
    expect(await check(a, 1, 300)).toBe(false);
    expect(await check(b, 1, 300)).toBe(true);
  });

  it.each([
    { p_key: "", p_max: 5, p_window_seconds: 60 },
    { p_key: "x".repeat(201), p_max: 5, p_window_seconds: 60 },
    { p_key: "k", p_max: 0, p_window_seconds: 60 },
    { p_key: "k", p_max: 5, p_window_seconds: 0 },
    { p_key: "k", p_max: 5, p_window_seconds: 86_401 },
  ])("rejects invalid arguments %o", async (args) => {
    const { error } = await client.rpc("check_rate_limit", args);
    expect(error?.message).toContain("GF_INVALID_INPUT");
  });
});
