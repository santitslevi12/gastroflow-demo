import { z } from "zod";
import { STAFF_ROLES } from "@/lib/auth/roles";

/**
 * Demo hub inputs (Phase 5). None of them carries a restaurant identifier:
 * the demo tenant is resolved only by DEMO_RESTAURANT_SLUG on the server,
 * and `.strict()` rejects any extra field (slug, restaurantId, …).
 */

export const demoQuickLoginInputSchema = z.object({ role: z.enum(STAFF_ROLES) }).strict();

export const demoResetInputSchema = z.object({}).strict();

export const sandboxInputSchema = z
  .object({
    name: z.string().trim().min(2).max(60),
    slug: z.string().trim().toLowerCase().min(3).max(40),
    adminPin: z.string().regex(/^[0-9]{4}$/),
  })
  .strict();

export type SandboxInput = z.infer<typeof sandboxInputSchema>;
