import "server-only";

/**
 * Client IP for rate-limit buckets (CLAUDE.md §3.7).
 *
 * On Vercel the platform sets `x-forwarded-for` and its first hop is the
 * client address. Locally (next dev / start) there is usually no proxy, so we
 * fall back to `x-real-ip` and finally to the constant "local". The value is
 * reduced to IP characters only and capped, so a spoofed header can neither
 * inject into the bucket key nor exceed its length limit.
 */

const MAX_IP_LENGTH = 45; // longest textual IPv6 (with embedded IPv4)
export const FALLBACK_IP = "local";

function sanitize(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length === 0 || trimmed.length > MAX_IP_LENGTH) return null;
  return /^[0-9a-f:.]+$/.test(trimmed) ? trimmed : null;
}

interface HeaderReader {
  get(name: string): string | null;
}

export function clientIpFromHeaders(headers: HeaderReader): string {
  const forwardedFirstHop = headers.get("x-forwarded-for")?.split(",")[0];
  return sanitize(forwardedFirstHop) ?? sanitize(headers.get("x-real-ip")) ?? FALLBACK_IP;
}
