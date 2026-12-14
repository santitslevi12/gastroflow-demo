import "server-only";

import { getRestaurantBySlug, type RestaurantSummary } from "@/lib/services/restaurants";
import { getAdminClient } from "@/lib/supabase/admin";
import { qrTokenSchema } from "@/lib/validation/auth";

export interface GuestTable {
  restaurant: RestaurantSummary;
  table: { id: string; number: number; label: string | null };
}

/**
 * Resolves a guest QR link (`/r/[slug]/t/[qrToken]`, CLAUDE.md §3.5). The
 * token must belong to an active table *of the restaurant in the URL*;
 * anything else resolves to null (neutral 404, no hint which part was wrong).
 */
export async function findGuestTable(slug: string, qrToken: string): Promise<GuestTable | null> {
  if (!qrTokenSchema.safeParse(qrToken).success) return null;
  const restaurant = await getRestaurantBySlug(slug);
  if (!restaurant) return null;

  const { data, error } = await getAdminClient()
    .from("tables")
    .select("id, number, label")
    .eq("restaurant_id", restaurant.id)
    .eq("qr_token", qrToken)
    .eq("is_active", true)
    .maybeSingle();
  if (error) throw new Error(`findGuestTable failed: ${error.message}`);
  if (!data) return null;
  const table = data as { id: string; number: number; label: string | null };
  return { restaurant, table };
}
