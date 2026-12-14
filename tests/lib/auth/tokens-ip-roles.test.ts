/**
 * Pure auth helpers: session tokens + HMAC (§3.4), client IP for rate-limit
 * buckets (§3.7), role matrix and role home paths (§3.4).
 */
import { describe, expect, it } from "vitest";
import { clientIpFromHeaders, FALLBACK_IP } from "@/lib/auth/client-ip";
import { roleHomePath, SURFACE_ROLES, staffLoginPath } from "@/lib/auth/roles";
import { generateSessionToken, hashSessionToken, isSessionTokenFormat } from "@/lib/auth/tokens";

describe("session tokens", () => {
  it("are 32 random bytes in base64url", () => {
    const token = generateSessionToken();
    expect(Buffer.from(token, "base64url")).toHaveLength(32);
    expect(isSessionTokenFormat(token)).toBe(true);
    expect(generateSessionToken()).not.toBe(token);
  });

  it("rejects malformed cookie values", () => {
    for (const value of ["", "abc", "x".repeat(44), `${"a".repeat(42)}=`, `${"a".repeat(42)}/`]) {
      expect(isSessionTokenFormat(value)).toBe(false);
    }
  });

  it("stores a deterministic HMAC-SHA256 hex digest, not the token", () => {
    const token = generateSessionToken();
    const hash = hashSessionToken(token);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(hashSessionToken(token)).toBe(hash);
    expect(hash).not.toContain(token);
    expect(hashSessionToken(generateSessionToken())).not.toBe(hash);
  });
});

function headers(values: Record<string, string>) {
  return new Headers(values);
}

describe("clientIpFromHeaders", () => {
  it("uses the first x-forwarded-for hop", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "203.0.113.7, 10.0.0.1" }))).toBe("203.0.113.7");
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "2001:DB8::1" }))).toBe("2001:db8::1");
  });

  it("falls back to x-real-ip, then to a constant", () => {
    expect(clientIpFromHeaders(headers({ "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
    expect(clientIpFromHeaders(headers({}))).toBe(FALLBACK_IP);
  });

  it("ignores values that are not IP-shaped (no bucket-key injection)", () => {
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "evil:korzo-bisztro:x y" }))).toBe(FALLBACK_IP);
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "1".repeat(200) }))).toBe(FALLBACK_IP);
    expect(clientIpFromHeaders(headers({ "x-forwarded-for": "", "x-real-ip": "198.51.100.4" }))).toBe("198.51.100.4");
  });
});

describe("role matrix", () => {
  it("admin may use every surface; other roles only their own", () => {
    expect(SURFACE_ROLES.admin).toEqual(["admin"]);
    expect([...SURFACE_ROLES.waiter].sort()).toEqual(["admin", "waiter"]);
    expect([...SURFACE_ROLES.kitchen].sort()).toEqual(["admin", "kitchen"]);
    expect([...SURFACE_ROLES.bar].sort()).toEqual(["admin", "bar"]);
  });

  it("maps roles to their home surface", () => {
    expect(roleHomePath("korzo", "admin")).toBe("/r/korzo/admin");
    expect(roleHomePath("korzo", "waiter")).toBe("/r/korzo/staff/waiter");
    expect(roleHomePath("korzo", "kitchen")).toBe("/r/korzo/staff/kitchen");
    expect(roleHomePath("korzo", "bar")).toBe("/r/korzo/staff/bar");
    expect(staffLoginPath("korzo")).toBe("/r/korzo/staff/login");
  });
});
