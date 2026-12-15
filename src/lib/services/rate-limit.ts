import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";

/**
 * DB-backed rate limiting (CLAUDE.md §3.7). Works across serverless instances.
 *
 * Failure-only buckets (staff login, later the guest session PIN):
 *   1. `reserveFailureSlot` before checking the secret — atomic; refuses
 *      without incrementing when the window already holds `max` failures;
 *   2. on success, `releaseFailureSlot` gives that one slot back.
 * A success never resets or deletes the bucket: failures expire with the
 * window only. Reserving first keeps parallel guesses from overshooting.
 */

export interface RateLimitResult {
  allowed: boolean;
  /** Seconds until the current window ends (only meaningful when blocked). */
  retryAfterSeconds: number;
}

async function retryAfterSeconds(key: string, windowSeconds: number): Promise<number> {
  const { data, error } = await getAdminClient()
    .from("rate_limits")
    .select("window_start")
    .eq("bucket_key", key)
    .maybeSingle();
  if (error) throw new Error(`rate limit lookup failed: ${error.message}`);
  const windowStart = data ? Date.parse((data as { window_start: string }).window_start) : Date.now();
  const remainingMs = windowStart + windowSeconds * 1000 - Date.now();
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

/** Takes one failure slot in `key`, unless `max` failures are already counted in this window. */
export async function reserveFailureSlot(key: string, max: number, windowSeconds: number): Promise<RateLimitResult> {
  const { data, error } = await getAdminClient().rpc("reserve_rate_limit_attempt", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error(`reserve_rate_limit_attempt failed: ${error.message}`);
  if (data === true) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: await retryAfterSeconds(key, windowSeconds) };
}

/** Returns the slot taken by `reserveFailureSlot` after the attempt succeeded. */
export async function releaseFailureSlot(key: string, windowSeconds: number): Promise<void> {
  const { error } = await getAdminClient().rpc("release_rate_limit_attempt", {
    p_key: key,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error(`release_rate_limit_attempt failed: ${error.message}`);
}

/**
 * Counting bucket (every call counts, success or not): demo reset, sandbox
 * creation, quick login. Atomic upsert in `check_rate_limit`.
 */
export async function consumeRateLimit(key: string, max: number, windowSeconds: number): Promise<RateLimitResult> {
  const { data, error } = await getAdminClient().rpc("check_rate_limit", {
    p_key: key,
    p_max: max,
    p_window_seconds: windowSeconds,
  });
  if (error) throw new Error(`check_rate_limit failed: ${error.message}`);
  if (data === true) return { allowed: true, retryAfterSeconds: 0 };
  return { allowed: false, retryAfterSeconds: await retryAfterSeconds(key, windowSeconds) };
}
