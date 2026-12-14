import { z } from "zod";
import { VOID_REASONS } from "@/lib/kds/types";

/** KDS input boundaries (CLAUDE.md §2: Zod for every input). */

export const kdsStationSchema = z.enum(["kitchen", "bar"]);

const itemId = z.uuid();
const version = z.number().int().min(1).max(1_000_000);

export const transitionInputSchema = z
  .object({
    itemId,
    toStatus: z.enum(["queued", "preparing", "ready"]),
    expectedVersion: version,
  })
  .strict();

export const voidInputSchema = z
  .object({
    itemId,
    quantity: z.number().int().min(1).max(99),
    reason: z.enum(VOID_REASONS),
    expectedVersion: version.nullable(),
  })
  .strict();

export const fireInputSchema = z.object({ itemId }).strict();

export const availabilityInputSchema = z
  .object({
    menuItemId: z.uuid(),
    available: z.boolean(),
  })
  .strict();

export type TransitionInput = z.infer<typeof transitionInputSchema>;
export type VoidInput = z.infer<typeof voidInputSchema>;
