import { z } from "zod";

/**
 * Realtime Broadcast topics and payload (CLAUDE.md §3.3). Topic strings are a
 * fixed format; payloads never carry names, prices, items, PINs or amounts.
 */

export type KdsStation = "kitchen" | "bar";

const uuidSchema = z.uuid();

function assertUuid(value: string, label: string): string {
  if (!uuidSchema.safeParse(value).success) {
    throw new Error(`Invalid ${label}: expected a UUID.`);
  }
  return value.toLowerCase();
}

export function staffTopic(restaurantId: string): string {
  return `gf:${assertUuid(restaurantId, "restaurantId")}:staff`;
}

export function kdsTopic(restaurantId: string, station: KdsStation): string {
  if (station !== "kitchen" && station !== "bar") {
    throw new Error("Invalid station: expected 'kitchen' or 'bar'.");
  }
  return `gf:${assertUuid(restaurantId, "restaurantId")}:kds:${station}`;
}

export function sessionTopic(restaurantId: string, tableSessionId: string): string {
  return `gf:${assertUuid(restaurantId, "restaurantId")}:session:${assertUuid(tableSessionId, "tableSessionId")}`;
}

export function menuTopic(restaurantId: string): string {
  return `gf:${assertUuid(restaurantId, "restaurantId")}:menu`;
}

/** The broadcast event name used for every sync ping. */
export const SYNC_EVENT = "sync";

export const syncPayloadSchema = z
  .object({
    type: z.literal("sync"),
    ts: z.number().int().nonnegative(),
  })
  .strict();

export type SyncPayload = z.infer<typeof syncPayloadSchema>;

export function makeSyncPayload(now: number = Date.now()): SyncPayload {
  return { type: "sync", ts: now };
}
