import "server-only";

import { randomBytes, randomInt, randomUUID } from "node:crypto";
import { hashPin, isPinFormat, isTrivialPin } from "@/lib/auth/pin";
import type { StaffRole } from "@/lib/auth/roles";
import { createStaffSession } from "@/lib/auth/session";
import { DEMO_RESTAURANT_SLUG, DEMO_SESSION_PIN, MENU, RESTAURANT, STAFF, TABLES, seedId } from "@/lib/demo/korzo-seed";
import { SANDBOX_GLOBAL_CAP, SANDBOX_MENU, SANDBOX_TTL_HOURS } from "@/lib/demo/sandbox-seed";
import { buildSeedJson } from "@/lib/demo/seed-json";
import { slugProblem } from "@/lib/demo/slug";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, staffTopic } from "@/lib/realtime/topics";
import { gfCodeOf } from "@/lib/services/errors";
import { consumeRateLimit } from "@/lib/services/rate-limit";
import { getAdminClient } from "@/lib/supabase/admin";
import type { SandboxInput } from "@/lib/validation/demo";

/**
 * Demo hub (Phase 5, CLAUDE.md §3.8). Everything here works only for
 * restaurants with is_demo = true, checked server-side. The Korzó demo is
 * resolved ONLY by DEMO_RESTAURANT_SLUG — no function here accepts a
 * restaurant identifier from a client.
 */

export const DEMO_RESET_MAX = 5;
export const DEMO_RESET_WINDOW_SECONDS = 10 * 60;
export const DEMO_LOGIN_MAX = 30;
export const DEMO_LOGIN_WINDOW_SECONDS = 10 * 60;
export const SANDBOX_CREATE_MAX = 3;
export const SANDBOX_CREATE_WINDOW_SECONDS = 60 * 60;

export const demoResetRateLimitKey = (ip: string) => `demo-reset:${ip}`;
export const demoLoginRateLimitKey = (ip: string) => `demo-login:${ip}`;
export const sandboxRateLimitKey = (ip: string) => `sandbox-create:${ip}`;

const SANDBOX_TABLES = [1];

function newQrToken(): string {
  return randomBytes(24).toString("base64url");
}

interface DemoRestaurant {
  id: string;
  slug: string;
  name: string;
}

/** Korzó by the server-side constant slug, only while it is a demo tenant. */
async function findDemoRestaurant(): Promise<DemoRestaurant | null> {
  const { data, error } = await getAdminClient()
    .from("restaurants")
    .select("id, slug, name, is_demo")
    .eq("slug", DEMO_RESTAURANT_SLUG)
    .maybeSingle();
  if (error) throw new Error(`findDemoRestaurant failed: ${error.message}`);
  const row = data as (DemoRestaurant & { is_demo: boolean }) | null;
  return row && row.is_demo ? { id: row.id, slug: row.slug, name: row.name } : null;
}

export async function purgeExpiredSandboxes(): Promise<number> {
  const { data, error } = await getAdminClient().rpc("purge_expired_sandboxes");
  if (error) throw new Error(`purge_expired_sandboxes failed: ${error.message}`);
  return Number(data ?? 0);
}

// ---------------------------------------------------------------------------
// Landing launcher
// ---------------------------------------------------------------------------

export type DemoLauncher =
  | { available: false }
  | { available: true; slug: string; restaurantName: string; table1Path: string | null };

/** Landing page data. Also purges expired sandboxes lazily (CLAUDE.md §3.8). */
export async function getDemoLauncher(): Promise<DemoLauncher> {
  await purgeExpiredSandboxes();
  const restaurant = await findDemoRestaurant();
  if (!restaurant) return { available: false };
  const { data, error } = await getAdminClient()
    .from("tables")
    .select("qr_token")
    .eq("restaurant_id", restaurant.id)
    .eq("number", 1)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(`getDemoLauncher failed: ${error.message}`);
  const token = (data as { qr_token: string } | null)?.qr_token;
  return {
    available: true,
    slug: restaurant.slug,
    restaurantName: restaurant.name,
    table1Path: token ? `/r/${restaurant.slug}/t/${token}` : null,
  };
}

// ---------------------------------------------------------------------------
// Quick login
// ---------------------------------------------------------------------------

export type DemoLoginResult =
  | { ok: true; slug: string; role: StaffRole; token: string; expiresAt: Date }
  | { ok: false; code: "unavailable" }
  | { ok: false; code: "rate_limited"; retryAfterSeconds: number };

export async function demoQuickLogin(role: StaffRole, ip: string): Promise<DemoLoginResult> {
  const restaurant = await findDemoRestaurant();
  if (!restaurant) return { ok: false, code: "unavailable" };
  const limit = await consumeRateLimit(demoLoginRateLimitKey(ip), DEMO_LOGIN_MAX, DEMO_LOGIN_WINDOW_SECONDS);
  if (!limit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const seedStaff = STAFF.find((member) => member.role === role);
  const db = getAdminClient();
  // Prefer the seed member of that role; fall back to any active member of the role.
  const { data, error } = await db
    .from("staff_users")
    .select("id")
    .eq("restaurant_id", restaurant.id)
    .eq("role", role)
    .eq("is_active", true)
    .order("created_at");
  if (error) throw new Error(`demoQuickLogin failed: ${error.message}`);
  const rows = (data ?? []) as { id: string }[];
  const preferred = seedStaff ? seedId(restaurant.id, `staff:${seedStaff.key}`) : null;
  const staff = rows.find((row) => row.id === preferred) ?? rows[0];
  if (!staff) return { ok: false, code: "unavailable" };

  const session = await createStaffSession(restaurant.id, staff.id);
  return { ok: true, slug: restaurant.slug, role, ...session };
}

// ---------------------------------------------------------------------------
// Demo reset
// ---------------------------------------------------------------------------

export type DemoResetResult =
  | { ok: true }
  | { ok: false; code: "unavailable" }
  | { ok: false; code: "rate_limited"; retryAfterSeconds: number };

export async function buildKorzoSeed(restaurantId: string) {
  const staff = await Promise.all(
    STAFF.map(async (member) => ({ key: member.key, name: member.name, role: member.role, pinHash: await hashPin(member.pin) })),
  );
  return buildSeedJson(restaurantId, {
    restaurant: { name: RESTAURANT.name, orderingMode: RESTAURANT.orderingMode, serviceFeePct: RESTAURANT.serviceFeePct },
    staff,
    tables: TABLES.map((table) => ({
      number: table.number,
      label: `Asztal ${table.number}`,
      zone: table.zone,
      capacity: table.capacity,
      qrToken: newQrToken(),
    })),
    menu: MENU,
    sessionPin: DEMO_SESSION_PIN,
    openedByStaffKey: "waiter",
  });
}

export async function resetDemo(ip: string): Promise<DemoResetResult> {
  const restaurant = await findDemoRestaurant();
  if (!restaurant) return { ok: false, code: "unavailable" };
  const limit = await consumeRateLimit(demoResetRateLimitKey(ip), DEMO_RESET_MAX, DEMO_RESET_WINDOW_SECONDS);
  if (!limit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const { error } = await getAdminClient().rpc("reset_demo_tenant_tx", {
    p_restaurant_id: restaurant.id,
    p_seed: await buildKorzoSeed(restaurant.id),
  });
  if (error) {
    if (gfCodeOf(error.message) === "GF_NOT_DEMO") return { ok: false, code: "unavailable" };
    throw new Error(`resetDemo failed: ${error.message}`);
  }
  await emitSync([
    staffTopic(restaurant.id),
    kdsTopic(restaurant.id, "kitchen"),
    kdsTopic(restaurant.id, "bar"),
    menuTopic(restaurant.id),
  ]);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Sandbox wizard
// ---------------------------------------------------------------------------

export type SandboxCode =
  | "slug_format"
  | "slug_reserved"
  | "slug_taken"
  | "pin_format"
  | "pin_trivial"
  | "sandbox_cap"
  | "rate_limited";

export type SandboxResult =
  | { ok: true; slug: string; name: string; table1Path: string; expiresAt: string }
  | { ok: false; code: SandboxCode; retryAfterSeconds?: number };

export async function createSandbox(input: SandboxInput, ip: string): Promise<SandboxResult> {
  const problem = slugProblem(input.slug);
  if (problem) return { ok: false, code: problem === "format" ? "slug_format" : "slug_reserved" };
  if (!isPinFormat(input.adminPin)) return { ok: false, code: "pin_format" };
  if (isTrivialPin(input.adminPin)) return { ok: false, code: "pin_trivial" };

  const limit = await consumeRateLimit(sandboxRateLimitKey(ip), SANDBOX_CREATE_MAX, SANDBOX_CREATE_WINDOW_SECONDS);
  if (!limit.allowed) return { ok: false, code: "rate_limited", retryAfterSeconds: limit.retryAfterSeconds };

  const restaurantId = randomUUID();
  const tokens = SANDBOX_TABLES.map(() => newQrToken());
  const seed = buildSeedJson(restaurantId, {
    restaurant: { name: input.name, orderingMode: "waiter_approval", serviceFeePct: 10 },
    staff: [{ key: "admin", name: "Admin", role: "admin", pinHash: await hashPin(input.adminPin) }],
    tables: SANDBOX_TABLES.map((number, index) => ({
      number,
      label: `Asztal ${number}`,
      zone: null,
      capacity: 4,
      qrToken: tokens[index],
    })),
    menu: SANDBOX_MENU,
    sessionPin: String(randomInt(1000, 10000)),
    openedByStaffKey: "admin",
  });

  const { error } = await getAdminClient().rpc("create_sandbox_tenant_tx", {
    p_restaurant_id: restaurantId,
    p_slug: input.slug,
    p_seed: seed,
    p_ttl_hours: SANDBOX_TTL_HOURS,
    p_cap: SANDBOX_GLOBAL_CAP,
  });
  if (error) {
    const code = gfCodeOf(error.message);
    if (code === "GF_SLUG_TAKEN" || error.code === "23505") return { ok: false, code: "slug_taken" };
    if (code === "GF_SANDBOX_CAP") return { ok: false, code: "sandbox_cap" };
    throw new Error(`createSandbox failed: ${error.message}`);
  }

  const { data, error: readError } = await getAdminClient()
    .from("restaurants")
    .select("expires_at")
    .eq("id", restaurantId)
    .single();
  if (readError) throw new Error(`createSandbox read failed: ${readError.message}`);
  return {
    ok: true,
    slug: input.slug,
    name: input.name,
    table1Path: `/r/${input.slug}/t/${tokens[0]}`,
    expiresAt: (data as { expires_at: string }).expires_at,
  };
}
