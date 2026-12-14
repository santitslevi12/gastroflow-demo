/**
 * PIN login + rate limiting (CLAUDE.md §3.4, §3.7, §10 auth): right PIN,
 * wrong PIN, inactive staff, lock after 5 failures per ip+slug, only failures
 * count (a success never resets the bucket), independent buckets.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LOGIN_MAX_FAILURES, LOGIN_WINDOW_SECONDS, loginRateLimitKey, loginWithPin } from "@/lib/auth/login";
import { hashSessionToken } from "@/lib/auth/tokens";
import { connectDb } from "../../helpers/supabase";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
let tenant: TestTenant;
let other: TestTenant;
let ipCounter = 0;

/** A fresh documentation-range IP per test, so buckets never collide. */
function freshIp(): string {
  ipCounter++;
  return `192.0.2.${ipCounter}`;
}

beforeAll(async () => {
  tenant = await createTestTenant(sql, {
    staff: {
      admin: ["admin", "5823"],
      kitchen: ["kitchen", "2604"],
      gone: ["waiter", "9147"],
    },
  });
  await sql`update public.staff_users set is_active = false where id = ${tenant.staff.gone.id}`;
  other = await createTestTenant(sql, { staff: { waiter: ["waiter", "7391"] } });
});

afterAll(async () => {
  await deleteTestTenants(sql, [tenant, other].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("loginWithPin", () => {
  it("logs in with the right PIN and creates a session for that staff user", async () => {
    const result = await loginWithPin({ slug: tenant.slug, pin: "2604", ip: freshIp() });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.role).toBe("kitchen");
    expect(result.staffId).toBe(tenant.staff.kitchen.id);
    const rows = await sql<{ staff_id: string; restaurant_id: string }[]>`
      select staff_id, restaurant_id from public.staff_sessions where token_hash = ${hashSessionToken(result.token)}
    `;
    expect(rows).toEqual([{ staff_id: tenant.staff.kitchen.id, restaurant_id: tenant.restaurantId }]);
  });

  it("rejects a wrong PIN", async () => {
    expect(await loginWithPin({ slug: tenant.slug, pin: "0001", ip: freshIp() })).toEqual({
      ok: false,
      reason: "invalid_pin",
    });
  });

  it("rejects malformed PINs as wrong", async () => {
    for (const pin of ["", "12", "abcd", "58230"]) {
      expect(await loginWithPin({ slug: tenant.slug, pin, ip: freshIp() })).toEqual({
        ok: false,
        reason: "invalid_pin",
      });
    }
  });

  it("rejects the PIN of a deactivated staff user", async () => {
    expect(await loginWithPin({ slug: tenant.slug, pin: "9147", ip: freshIp() })).toEqual({
      ok: false,
      reason: "invalid_pin",
    });
  });

  it("does not accept another restaurant's staff PIN", async () => {
    expect(await loginWithPin({ slug: tenant.slug, pin: "7391", ip: freshIp() })).toEqual({
      ok: false,
      reason: "invalid_pin",
    });
  });

  it("reports an unknown restaurant", async () => {
    expect(await loginWithPin({ slug: "gf-test-nope-nope", pin: "5823", ip: freshIp() })).toEqual({
      ok: false,
      reason: "restaurant_not_found",
    });
  });

  it(`blocks after ${LOGIN_MAX_FAILURES} failures, even with the right PIN`, async () => {
    const ip = freshIp();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) {
      expect(await loginWithPin({ slug: tenant.slug, pin: "0001", ip })).toMatchObject({ reason: "invalid_pin" });
    }
    const blocked = await loginWithPin({ slug: tenant.slug, pin: "5823", ip });
    expect(blocked.ok).toBe(false);
    if (blocked.ok || blocked.reason !== "rate_limited") throw new Error("expected rate_limited");
    expect(blocked.retryAfterSeconds).toBeGreaterThan(0);
    expect(blocked.retryAfterSeconds).toBeLessThanOrEqual(LOGIN_WINDOW_SECONDS);

    // Same IP, other restaurant: separate bucket.
    expect((await loginWithPin({ slug: other.slug, pin: "7391", ip })).ok).toBe(true);
    // Other IP, same restaurant: separate bucket.
    expect((await loginWithPin({ slug: tenant.slug, pin: "5823", ip: freshIp() })).ok).toBe(true);
  });

  async function bucketAttempts(ip: string): Promise<number | null> {
    const rows = await sql<{ attempts: number }[]>`
      select attempts from public.rate_limits where bucket_key = ${loginRateLimitKey(ip, tenant.slug)}
    `;
    return rows.length === 0 ? null : rows[0].attempts;
  }

  it("regression: a successful login does not reset failures (insider cannot interleave guesses)", async () => {
    const ip = freshIp();
    for (let i = 0; i < 4; i++) {
      expect(await loginWithPin({ slug: tenant.slug, pin: "0001", ip })).toMatchObject({ reason: "invalid_pin" });
    }
    // The insider logs in with their own valid PIN...
    expect((await loginWithPin({ slug: tenant.slug, pin: "2604", ip })).ok).toBe(true);
    // ...which must not buy any extra guesses.
    expect(await loginWithPin({ slug: tenant.slug, pin: "0001", ip })).toMatchObject({ reason: "invalid_pin" });
    expect(await loginWithPin({ slug: tenant.slug, pin: "5823", ip })).toMatchObject({ reason: "rate_limited" });
    expect(await loginWithPin({ slug: tenant.slug, pin: "2604", ip })).toMatchObject({ reason: "rate_limited" });
  });

  it("counts only failures: successful logins leave the bucket unchanged", async () => {
    const ip = freshIp();
    for (let i = 0; i < 3; i++) {
      expect((await loginWithPin({ slug: tenant.slug, pin: "5823", ip })).ok).toBe(true);
    }
    expect(await bucketAttempts(ip)).toBe(0);
    await loginWithPin({ slug: tenant.slug, pin: "0001", ip });
    await loginWithPin({ slug: tenant.slug, pin: "0001", ip });
    expect((await loginWithPin({ slug: tenant.slug, pin: "5823", ip })).ok).toBe(true);
    expect(await bucketAttempts(ip)).toBe(2);
  });

  it("refused attempts are not counted", async () => {
    const ip = freshIp();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await loginWithPin({ slug: tenant.slug, pin: "0001", ip });
    expect(await bucketAttempts(ip)).toBe(LOGIN_MAX_FAILURES);
    for (let i = 0; i < 3; i++) {
      expect(await loginWithPin({ slug: tenant.slug, pin: "0001", ip })).toMatchObject({ reason: "rate_limited" });
    }
    expect(await bucketAttempts(ip)).toBe(LOGIN_MAX_FAILURES);
  });

  it("failures expire with the window, not with a success", async () => {
    const ip = freshIp();
    for (let i = 0; i < LOGIN_MAX_FAILURES; i++) await loginWithPin({ slug: tenant.slug, pin: "0001", ip });
    expect(await loginWithPin({ slug: tenant.slug, pin: "5823", ip })).toMatchObject({ reason: "rate_limited" });
    await sql`
      update public.rate_limits set window_start = now() - make_interval(secs => ${LOGIN_WINDOW_SECONDS + 1})
      where bucket_key = ${loginRateLimitKey(ip, tenant.slug)}
    `;
    expect((await loginWithPin({ slug: tenant.slug, pin: "5823", ip })).ok).toBe(true);
    expect(await bucketAttempts(ip)).toBe(0);
  });

  it("counts parallel guesses atomically", async () => {
    const ip = freshIp();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => loginWithPin({ slug: tenant.slug, pin: "0001", ip })),
    );
    const reasons = results.map((result) => (result.ok ? "ok" : result.reason));
    expect(reasons.filter((reason) => reason === "invalid_pin")).toHaveLength(LOGIN_MAX_FAILURES);
    expect(reasons.filter((reason) => reason === "rate_limited")).toHaveLength(10 - LOGIN_MAX_FAILURES);
  });
});
