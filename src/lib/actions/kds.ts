"use server";

import { requireStaffForAction, StaffAuthError } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import type { KdsActionResult, KdsStation, KdsStationMenuItem } from "@/lib/kds/types";
import {
  fireItem,
  getStationMenu,
  setItemAvailability,
  transitionItem,
  voidItem,
  type AvailabilityResult,
} from "@/lib/services/kds";
import {
  availabilityInputSchema,
  fireInputSchema,
  kdsStationSchema,
  transitionInputSchema,
  voidInputSchema,
} from "@/lib/validation/kds";

/**
 * KDS Server Actions (CLAUDE.md §3.4, §3.6). Thin wrappers: the restaurant and
 * the acting staff user always come from the verified `gf_staff` session for
 * the URL slug; the station only selects which surface's role list applies.
 * The RPCs enforce the station rule for kitchen/bar staff themselves.
 */

type Guarded = { ok: true; identity: StaffIdentity; station: KdsStation } | { ok: false; code: "unauthorized" | "forbidden" | "invalid_input" };

async function guard(slug: unknown, station: unknown): Promise<Guarded> {
  const parsedStation = kdsStationSchema.safeParse(station);
  if (typeof slug !== "string" || !parsedStation.success) return { ok: false, code: "invalid_input" };
  try {
    const identity = await requireStaffForAction({ slug, roles: SURFACE_ROLES[parsedStation.data] });
    return { ok: true, identity, station: parsedStation.data };
  } catch (error) {
    if (error instanceof StaffAuthError) return { ok: false, code: error.status === 401 ? "unauthorized" : "forbidden" };
    throw error;
  }
}

export async function transitionItemAction(slug: string, station: KdsStation, input: unknown): Promise<KdsActionResult> {
  const auth = await guard(slug, station);
  if (!auth.ok) return auth;
  const parsed = transitionInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return transitionItem({
    restaurantId: auth.identity.restaurant.id,
    staffId: auth.identity.staffId,
    itemId: parsed.data.itemId,
    toStatus: parsed.data.toStatus,
    expectedVersion: parsed.data.expectedVersion,
  });
}

export async function voidItemAction(slug: string, station: KdsStation, input: unknown): Promise<KdsActionResult> {
  const auth = await guard(slug, station);
  if (!auth.ok) return auth;
  const parsed = voidInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return voidItem({
    restaurantId: auth.identity.restaurant.id,
    staffId: auth.identity.staffId,
    ...parsed.data,
  });
}

export async function fireItemAction(slug: string, station: KdsStation, input: unknown): Promise<KdsActionResult> {
  const auth = await guard(slug, station);
  if (!auth.ok) return auth;
  const parsed = fireInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return fireItem({ restaurantId: auth.identity.restaurant.id, staffId: auth.identity.staffId, itemId: parsed.data.itemId });
}

export type StationMenuResult =
  | { ok: true; items: KdsStationMenuItem[] }
  | { ok: false; code: "unauthorized" | "forbidden" | "invalid_input" };

export async function listStationMenuAction(slug: string, station: KdsStation): Promise<StationMenuResult> {
  const auth = await guard(slug, station);
  if (!auth.ok) return auth;
  return { ok: true, items: await getStationMenu(auth.identity.restaurant.id, auth.station) };
}

export async function setAvailabilityAction(
  slug: string,
  station: KdsStation,
  input: unknown,
): Promise<AvailabilityResult | { ok: false; code: "unauthorized" | "invalid_input" }> {
  const auth = await guard(slug, station);
  if (!auth.ok) return auth;
  const parsed = availabilityInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return setItemAvailability({
    restaurantId: auth.identity.restaurant.id,
    station: auth.station,
    menuItemId: parsed.data.menuItemId,
    available: parsed.data.available,
  });
}
