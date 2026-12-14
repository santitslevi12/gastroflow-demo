import "server-only";

import { createHmac, randomBytes } from "node:crypto";
import { getServerEnv } from "@/lib/env";

/**
 * Opaque session tokens (CLAUDE.md §3.4/§3.5). The cookie holds a random
 * 32-byte token; the database stores only HMAC-SHA256(APP_SECRET, token), so a
 * leaked table cannot be replayed as cookies.
 */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function generateSessionToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Cheap shape check before hashing/looking up a cookie value. */
export function isSessionTokenFormat(token: string): boolean {
  return TOKEN_PATTERN.test(token);
}

export function hashSessionToken(token: string): string {
  return createHmac("sha256", getServerEnv().APP_SECRET).update(token, "utf8").digest("hex");
}
