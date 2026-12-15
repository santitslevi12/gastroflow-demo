import "server-only";

import { roundHalfUp } from "@/lib/money/calculator";
import { getAdminClient } from "@/lib/supabase/admin";
import { addDays, businessDateOf, rangeFor, type BusinessDate, type RangeKind } from "@/lib/time/business-day";

/**
 * Áttekintés KPIs (Phase 5). Business-day aware: the range comes from
 * `src/lib/time/business-day.ts` with the restaurant's timezone and cutoff;
 * aggregation happens in `admin_overview_stats` (one round trip).
 */

export const PAYMENT_METHODS_ORDER = ["cash", "card", "szep_card"] as const;
export type OverviewMethod = (typeof PAYMENT_METHODS_ORDER)[number];

export interface AdminOverview {
  range: RangeKind;
  /** First and last business date covered (inclusive). */
  fromDate: BusinessDate;
  toDate: BusinessDate;
  revenue: { method: OverviewMethod; count: number; totalHuf: number }[];
  revenueTotalHuf: number;
  serviceFeeHuf: number;
  tipHuf: number;
  closedSessions: number;
  averagePerSessionHuf: number | null;
  stations: { station: "kitchen" | "bar"; prepCount: number; prepAvgSeconds: number | null; waitCount: number; waitAvgSeconds: number | null }[];
  topItems: { menuItemId: string; nameHu: string; quantity: number }[];
  voids: { reason: string; count: number }[];
}

interface StatsRow {
  payments: { method: OverviewMethod; count: number; total_huf: number; service_fee_huf: number; tip_huf: number }[];
  sessions: { closed_count: number; paid_total_huf: number };
  stations: { station: "kitchen" | "bar"; prep_count: number; prep_avg_seconds: number | null; wait_count: number; wait_avg_seconds: number | null }[];
  top_items: { menu_item_id: string; name_hu: string; quantity: number }[];
  voids: { reason: string; count: number }[];
}

export function isRangeKind(value: unknown): value is RangeKind {
  return value === "today" || value === "yesterday" || value === "last7";
}

export async function getAdminOverview(restaurantId: string, kind: RangeKind, now = new Date()): Promise<AdminOverview> {
  const db = getAdminClient();
  const { data: restaurant, error: restaurantError } = await db
    .from("restaurants")
    .select("timezone, business_day_cutoff_hour")
    .eq("id", restaurantId)
    .single();
  if (restaurantError) throw new Error(`getAdminOverview failed: ${restaurantError.message}`);
  const { timezone, business_day_cutoff_hour: cutoff } = restaurant as { timezone: string; business_day_cutoff_hour: number };

  const range = rangeFor(kind, now, timezone, cutoff);
  const today = businessDateOf(now, timezone, cutoff);
  const toDate = kind === "yesterday" ? addDays(today, -1) : today;
  const fromDate = kind === "last7" ? addDays(today, -6) : toDate;

  const { data, error } = await db.rpc("admin_overview_stats", {
    p_restaurant_id: restaurantId,
    p_from: range.from.toISOString(),
    p_to: range.to.toISOString(),
  });
  if (error) throw new Error(`admin_overview_stats failed: ${error.message}`);
  const stats = data as StatsRow;

  const byMethod = new Map(stats.payments.map((row) => [row.method, row]));
  const revenue = PAYMENT_METHODS_ORDER.map((method) => ({
    method,
    count: byMethod.get(method)?.count ?? 0,
    totalHuf: Number(byMethod.get(method)?.total_huf ?? 0),
  }));
  const closed = stats.sessions.closed_count;

  return {
    range: kind,
    fromDate,
    toDate,
    revenue,
    revenueTotalHuf: revenue.reduce((sum, row) => sum + row.totalHuf, 0),
    serviceFeeHuf: stats.payments.reduce((sum, row) => sum + Number(row.service_fee_huf), 0),
    tipHuf: stats.payments.reduce((sum, row) => sum + Number(row.tip_huf), 0),
    closedSessions: closed,
    averagePerSessionHuf: closed > 0 ? roundHalfUp(Number(stats.sessions.paid_total_huf), closed) : null,
    stations: stats.stations.map((row) => ({
      station: row.station,
      prepCount: row.prep_count,
      prepAvgSeconds: row.prep_avg_seconds,
      waitCount: row.wait_count,
      waitAvgSeconds: row.wait_avg_seconds,
    })),
    topItems: stats.top_items.map((row) => ({ menuItemId: row.menu_item_id, nameHu: row.name_hu, quantity: row.quantity })),
    voids: stats.voids,
  };
}
