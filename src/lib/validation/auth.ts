import { z } from "zod";

/** Restaurant slug (CLAUDE.md §4). */
export const slugSchema = z.string().regex(/^[a-z0-9-]{3,40}$/);

/** Staff PIN: exactly four digits. */
export const staffPinSchema = z.string().regex(/^[0-9]{4}$/);

/** Table QR token: 22–64 base64url chars (matches the DB check). */
export const qrTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/);

export const staffLoginInputSchema = z.object({
  slug: slugSchema,
  pin: staffPinSchema,
});
