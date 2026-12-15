import "server-only";

import type { AdminResult, AdminSettings } from "@/lib/admin/types";
import { pctToBasisPoints } from "@/lib/money/calculator";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic, staffTopic } from "@/lib/realtime/topics";
import { getAdminClient } from "@/lib/supabase/admin";
import { basisPointsToPctText, type SettingsInput } from "@/lib/validation/admin";

/**
 * Restaurant settings (Beállítások). The update lists its columns explicitly:
 * `slug`, `is_demo`, `expires_at` and `timezone` are never writable here
 * (CLAUDE.md §3.8; DECISIONS.md Phase 5).
 */

interface SettingsRow {
  name: string;
  ordering_mode: AdminSettings["orderingMode"];
  service_fee_pct: string | number;
  business_day_cutoff_hour: number;
  kds_warn_minutes: number;
  kds_late_minutes: number;
}

export async function getAdminSettings(restaurantId: string): Promise<AdminSettings> {
  const { data, error } = await getAdminClient()
    .from("restaurants")
    .select("name, ordering_mode, service_fee_pct, business_day_cutoff_hour, kds_warn_minutes, kds_late_minutes")
    .eq("id", restaurantId)
    .single();
  if (error) throw new Error(`getAdminSettings failed: ${error.message}`);
  const row = data as SettingsRow;
  return {
    name: row.name,
    orderingMode: row.ordering_mode,
    serviceFeePct: basisPointsToPctText(pctToBasisPoints(row.service_fee_pct)),
    businessDayCutoffHour: row.business_day_cutoff_hour,
    kdsWarnMinutes: row.kds_warn_minutes,
    kdsLateMinutes: row.kds_late_minutes,
  };
}

export async function saveSettings(restaurantId: string, input: SettingsInput): Promise<AdminResult> {
  if (input.kdsWarnMinutes >= input.kdsLateMinutes) return { ok: false, code: "thresholds" };
  const update = {
    name: input.name,
    ordering_mode: input.orderingMode,
    service_fee_pct: basisPointsToPctText(input.serviceFeePct),
    business_day_cutoff_hour: input.businessDayCutoffHour,
    kds_warn_minutes: input.kdsWarnMinutes,
    kds_late_minutes: input.kdsLateMinutes,
  };
  const { data, error } = await getAdminClient().from("restaurants").update(update).eq("id", restaurantId).select("id");
  if (error) throw new Error(`saveSettings failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await emitSync([
    staffTopic(restaurantId),
    kdsTopic(restaurantId, "kitchen"),
    kdsTopic(restaurantId, "bar"),
    menuTopic(restaurantId),
  ]);
  return { ok: true };
}
