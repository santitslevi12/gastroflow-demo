import "server-only";

import { randomBytes } from "node:crypto";
import type { AdminResult, AdminSaveResult, AdminTable } from "@/lib/admin/types";
import { emitSync } from "@/lib/realtime/emit";
import { staffTopic } from "@/lib/realtime/topics";
import { getAdminClient } from "@/lib/supabase/admin";
import type { TableInput } from "@/lib/validation/admin";

/**
 * Admin table management (Asztalok & QR). Tables are soft-deleted; a table
 * with a live (open/paying) session cannot be deactivated. "QR újragenerálása"
 * replaces the static board token, so the old printed QR stops working at once.
 */

const MAX_TABLES = 500;
const UNIQUE_VIOLATION = "23505";

/** 24 random bytes → 32 base64url chars (CLAUDE.md §3.5: ≥ 22 chars, CSPRNG). */
export function newQrToken(): string {
  return randomBytes(24).toString("base64url");
}

interface TableRow {
  id: string;
  number: number;
  label: string | null;
  zone: string | null;
  capacity: number;
  qr_token: string;
  is_active: boolean;
}

export async function getAdminTables(restaurantId: string): Promise<AdminTable[]> {
  const db = getAdminClient();
  const [tables, live] = await Promise.all([
    db
      .from("tables")
      .select("id, number, label, zone, capacity, qr_token, is_active")
      .eq("restaurant_id", restaurantId)
      .order("number", { ascending: true })
      .limit(MAX_TABLES),
    db
      .from("table_sessions")
      .select("table_id")
      .eq("restaurant_id", restaurantId)
      .in("status", ["open", "paying"])
      .limit(MAX_TABLES),
  ]);
  if (tables.error) throw new Error(`getAdminTables failed: ${tables.error.message}`);
  if (live.error) throw new Error(`getAdminTables failed: ${live.error.message}`);
  const liveTables = new Set(((live.data ?? []) as { table_id: string }[]).map((row) => row.table_id));
  return ((tables.data ?? []) as TableRow[]).map((row) => ({
    id: row.id,
    number: row.number,
    label: row.label,
    zone: row.zone,
    capacity: row.capacity,
    qrToken: row.qr_token,
    isActive: row.is_active,
    hasLiveSession: liveTables.has(row.id),
  }));
}

async function hasLiveSession(restaurantId: string, tableId: string): Promise<boolean> {
  const { data, error } = await getAdminClient()
    .from("table_sessions")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("table_id", tableId)
    .in("status", ["open", "paying"])
    .limit(1);
  if (error) throw new Error(`hasLiveSession failed: ${error.message}`);
  return (data ?? []).length > 0;
}

export async function saveTable(restaurantId: string, input: TableInput): Promise<AdminSaveResult> {
  const db = getAdminClient();
  const values = {
    number: input.number,
    label: input.label,
    zone: input.zone,
    capacity: input.capacity,
    is_active: input.isActive,
  };

  if (input.id === undefined) {
    const { data, error } = await db
      .from("tables")
      .insert({ ...values, restaurant_id: restaurantId, qr_token: newQrToken() })
      .select("id")
      .single();
    if (error?.code === UNIQUE_VIOLATION) return { ok: false, code: "number_taken" };
    if (error) throw new Error(`saveTable insert failed: ${error.message}`);
    await emitSync([staffTopic(restaurantId)]);
    return { ok: true, id: (data as { id: string }).id };
  }

  if (!input.isActive && (await hasLiveSession(restaurantId, input.id))) return { ok: false, code: "table_in_use" };
  const { data, error } = await db
    .from("tables")
    .update(values)
    .eq("restaurant_id", restaurantId)
    .eq("id", input.id)
    .select("id");
  if (error?.code === UNIQUE_VIOLATION) return { ok: false, code: "number_taken" };
  if (error) throw new Error(`saveTable update failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await emitSync([staffTopic(restaurantId)]);
  return { ok: true, id: input.id };
}

/** Soft delete; refused while the table has an open/paying session. */
export async function deactivateTable(restaurantId: string, tableId: string): Promise<AdminResult> {
  if (await hasLiveSession(restaurantId, tableId)) return { ok: false, code: "table_in_use" };
  const { data, error } = await getAdminClient()
    .from("tables")
    .update({ is_active: false })
    .eq("restaurant_id", restaurantId)
    .eq("id", tableId)
    .select("id");
  if (error) throw new Error(`deactivateTable failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await emitSync([staffTopic(restaurantId)]);
  return { ok: true };
}

/** New board token; the previous guest URL resolves to the neutral 404 from now on. */
export async function regenerateQrToken(restaurantId: string, tableId: string): Promise<AdminResult> {
  const { data, error } = await getAdminClient()
    .from("tables")
    .update({ qr_token: newQrToken() })
    .eq("restaurant_id", restaurantId)
    .eq("id", tableId)
    .select("id");
  if (error) throw new Error(`regenerateQrToken failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  return { ok: true };
}
