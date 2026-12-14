import "server-only";

import { cookies } from "next/headers";
import { GUEST_SESSION_TTL_SECONDS } from "@/lib/services/guest-access";

/**
 * Next.js glue for the `gf_guest` cookie (CLAUDE.md §3.5). HttpOnly, scoped
 * by Path to one table's guest URL (so boards of different tables in one
 * browser never clash), and bound to one table session in the database.
 */

export const GUEST_COOKIE = "gf_guest";

export function guestCookiePath(slug: string, qrToken: string): string {
  return `/r/${slug}/t/${qrToken}`;
}

export async function readGuestToken(): Promise<string | undefined> {
  return (await cookies()).get(GUEST_COOKIE)?.value;
}

/** Server Actions / Route Handlers only. */
export async function setGuestCookie(slug: string, qrToken: string, token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(GUEST_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: guestCookiePath(slug, qrToken),
    maxAge: GUEST_SESSION_TTL_SECONDS,
    expires: expiresAt,
  });
}
