/**
 * Staff session guard (CLAUDE.md §3.4, §10 auth): valid session, revoked
 * (logout, deactivation, PIN change), expired, cross-tenant slug mismatch,
 * role mismatch, inactive staff. Uses two throwaway tenants.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import {
  authenticateStaff,
  createStaffSession,
  revokeAllSessionsForStaff,
  revokeSessionByToken,
  STAFF_SESSION_TTL_SECONDS,
} from "@/lib/auth/session";
import { generateSessionToken, hashSessionToken } from "@/lib/auth/tokens";
import { changeStaffPin, deactivateStaff } from "@/lib/services/staff";
import { connectDb } from "../../helpers/supabase";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  a = await createTestTenant(sql, {
    staff: {
      admin: ["admin", "5823"],
      waiter: ["waiter", "7391"],
      kitchen: ["kitchen", "2604"],
      bar: ["bar", "8152"],
      leaver: ["waiter", "4417"],
      pinChanger: ["waiter", "6038"],
    },
  });
  b = await createTestTenant(sql, { staff: { admin: ["admin", "5823"] } });
});

afterAll(async () => {
  await deleteTestTenants(sql, [a, b].filter(Boolean));
  await sql.end({ timeout: 5 });
});

async function sessionFor(tenant: TestTenant, key: string) {
  return createStaffSession(tenant.restaurantId, tenant.staff[key].id);
}

describe("createStaffSession", () => {
  it("stores only the HMAC of the token, with an 8-hour expiry", async () => {
    const { token, expiresAt } = await sessionFor(a, "waiter");
    const rows = await sql<{ token_hash: string; expires_at: Date; restaurant_id: string }[]>`
      select token_hash, expires_at, restaurant_id from public.staff_sessions where token_hash = ${hashSessionToken(token)}
    `;
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).not.toBe(token);
    expect(rows[0].restaurant_id).toBe(a.restaurantId);
    const ttlMs = rows[0].expires_at.getTime() - Date.now();
    expect(ttlMs).toBeGreaterThan((STAFF_SESSION_TTL_SECONDS - 60) * 1000);
    expect(ttlMs).toBeLessThanOrEqual(STAFF_SESSION_TTL_SECONDS * 1000);
    expect(expiresAt.getTime()).toBe(rows[0].expires_at.getTime());
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from public.staff_sessions where token_hash = ${token}
    `;
    expect(n).toBe(0);
  });
});

describe("authenticateStaff", () => {
  it("accepts a valid session for the right restaurant and role", async () => {
    const { token } = await sessionFor(a, "waiter");
    const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.waiter });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.identity.staffId).toBe(a.staff.waiter.id);
      expect(result.identity.role).toBe("waiter");
      expect(result.identity.restaurant.id).toBe(a.restaurantId);
    }
  });

  it("lets admin into every staff surface", async () => {
    const { token } = await sessionFor(a, "admin");
    for (const roles of Object.values(SURFACE_ROLES)) {
      expect((await authenticateStaff({ slug: a.slug, token, roles })).ok).toBe(true);
    }
  });

  it.each([
    ["waiter", ["admin", "kitchen", "bar"]],
    ["kitchen", ["admin", "waiter", "bar"]],
    ["bar", ["admin", "waiter", "kitchen"]],
  ] as const)("denies %s on other surfaces (role mismatch)", async (key, surfaces) => {
    const { token } = await sessionFor(a, key);
    for (const surface of surfaces) {
      const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES[surface] });
      expect(result).toEqual({ ok: false, reason: "role_forbidden" });
    }
  });

  it("denies a session of tenant A on tenant B's slug (cross-tenant)", async () => {
    const { token } = await sessionFor(a, "admin");
    const result = await authenticateStaff({ slug: b.slug, token, roles: SURFACE_ROLES.admin });
    expect(result).toEqual({ ok: false, reason: "tenant_mismatch" });
  });

  it("rejects an expired session", async () => {
    const { token } = await sessionFor(a, "waiter");
    await sql`
      update public.staff_sessions set expires_at = now() - interval '1 second'
      where token_hash = ${hashSessionToken(token)}
    `;
    const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.waiter });
    expect(result).toEqual({ ok: false, reason: "expired" });
  });

  it("rejects a logged-out (revoked) session", async () => {
    const { token } = await sessionFor(a, "waiter");
    await revokeSessionByToken(token);
    const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.waiter });
    expect(result).toEqual({ ok: false, reason: "revoked" });
  });

  it("rejects missing, malformed and unknown tokens", async () => {
    for (const token of [undefined, "", "not-a-token", generateSessionToken()]) {
      const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.admin });
      expect(result).toEqual({ ok: false, reason: "no_session" });
    }
  });

  it("reports an unknown restaurant slug", async () => {
    const { token } = await sessionFor(a, "admin");
    for (const slug of ["gf-test-does-not-exist", "Bad Slug!", ""]) {
      expect(await authenticateStaff({ slug, token, roles: SURFACE_ROLES.admin })).toEqual({
        ok: false,
        reason: "restaurant_not_found",
      });
    }
  });

  it("rejects a session whose staff user is inactive, even if not revoked", async () => {
    const { token } = await sessionFor(a, "kitchen");
    await sql`update public.staff_users set is_active = false where id = ${a.staff.kitchen.id}`;
    try {
      const result = await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.kitchen });
      expect(result).toEqual({ ok: false, reason: "staff_inactive" });
    } finally {
      await sql`update public.staff_users set is_active = true where id = ${a.staff.kitchen.id}`;
    }
  });
});

describe("revocation", () => {
  it("deactivating a staff user revokes all of their sessions", async () => {
    const first = await sessionFor(a, "leaver");
    const second = await sessionFor(a, "leaver");
    const other = await sessionFor(a, "bar");

    expect(await deactivateStaff(a.restaurantId, a.staff.leaver.id)).toEqual({ ok: true });

    for (const { token } of [first, second]) {
      expect(await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.waiter })).toEqual({
        ok: false,
        reason: "revoked",
      });
    }
    const [{ n }] = await sql<{ n: number }[]>`
      select count(*)::int as n from public.staff_sessions
      where staff_id = ${a.staff.leaver.id} and revoked_at is null
    `;
    expect(n).toBe(0);
    // Other staff are unaffected.
    expect((await authenticateStaff({ slug: a.slug, token: other.token, roles: SURFACE_ROLES.bar })).ok).toBe(true);
  });

  it("changing a PIN revokes all of that user's sessions", async () => {
    const { token } = await sessionFor(a, "pinChanger");
    expect(await changeStaffPin(a.restaurantId, a.staff.pinChanger.id, "3962")).toEqual({ ok: true });
    expect(await authenticateStaff({ slug: a.slug, token, roles: SURFACE_ROLES.waiter })).toEqual({
      ok: false,
      reason: "revoked",
    });
  });

  it("revokeAllSessionsForStaff is scoped to the given restaurant", async () => {
    const { token } = await sessionFor(b, "admin");
    // Tenant A's id with tenant B's staff id must not touch B's sessions.
    await revokeAllSessionsForStaff(a.restaurantId, b.staff.admin.id);
    expect((await authenticateStaff({ slug: b.slug, token, roles: SURFACE_ROLES.admin })).ok).toBe(true);
    await revokeAllSessionsForStaff(b.restaurantId, b.staff.admin.id);
    expect((await authenticateStaff({ slug: b.slug, token, roles: SURFACE_ROLES.admin })).ok).toBe(false);
  });
});
