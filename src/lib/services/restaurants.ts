import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { slugSchema } from "@/lib/validation/auth";

export interface RestaurantSummary {
  id: string;
  slug: string;
  name: string;
  is_demo: boolean;
  ordering_mode: "pin_required" | "waiter_approval";
}

interface RestaurantRow extends RestaurantSummary {
  expires_at: string | null;
}

/**
 * Resolves a restaurant from the URL slug. Invalid slugs and expired sandbox
 * tenants resolve to null (callers render a neutral 404).
 */
export async function getRestaurantBySlug(slug: string): Promise<RestaurantSummary | null> {
  if (!slugSchema.safeParse(slug).success) return null;
  const { data, error } = await getAdminClient()
    .from("restaurants")
    .select("id, slug, name, is_demo, ordering_mode, expires_at")
    .eq("slug", slug)
    .maybeSingle();
  if (error) throw new Error(`getRestaurantBySlug failed: ${error.message}`);
  const row = data as RestaurantRow | null;
  if (!row) return null;
  if (row.expires_at !== null && Date.parse(row.expires_at) <= Date.now()) return null;
  return { id: row.id, slug: row.slug, name: row.name, is_demo: row.is_demo, ordering_mode: row.ordering_mode };
}
