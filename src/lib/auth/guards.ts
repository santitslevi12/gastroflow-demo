import "server-only";

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { staffLoginPath, type StaffRole } from "@/lib/auth/roles";
import { authenticateStaff, STAFF_SESSION_TTL_SECONDS, type StaffIdentity } from "@/lib/auth/session";

/**
 * Next.js glue for staff auth (CLAUDE.md §3.4): the `gf_staff` cookie and the
 * `requireStaff` guards. All decisions are made in `authenticateStaff`.
 */

export const STAFF_COOKIE = "gf_staff";

export async function readStaffToken(): Promise<string | undefined> {
  return (await cookies()).get(STAFF_COOKIE)?.value;
}

/** Server Actions / Route Handlers only. */
export async function setStaffCookie(token: string, expiresAt: Date): Promise<void> {
  (await cookies()).set(STAFF_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: STAFF_SESSION_TTL_SECONDS,
    expires: expiresAt,
  });
}

/** Server Actions / Route Handlers only. */
export async function clearStaffCookie(): Promise<void> {
  (await cookies()).delete({ name: STAFF_COOKIE, path: "/" });
}

/**
 * Page guard. Unknown restaurant → 404; any other failure (no/expired/revoked
 * session, other tenant, inactive staff, wrong role) → the login page.
 */
export async function requireStaff(input: { slug: string; roles: readonly StaffRole[] }): Promise<StaffIdentity> {
  const result = await authenticateStaff({ ...input, token: await readStaffToken() });
  if (result.ok) return result.identity;
  if (result.reason === "restaurant_not_found") notFound();
  redirect(staffLoginPath(input.slug));
}

/** The current staff identity for this restaurant (any role), or null. */
export async function getCurrentStaff(slug: string): Promise<StaffIdentity | null> {
  const result = await authenticateStaff({
    slug,
    token: await readStaffToken(),
    roles: ["admin", "waiter", "kitchen", "bar"],
  });
  return result.ok ? result.identity : null;
}

export class StaffAuthError extends Error {
  constructor(readonly status: 401 | 403) {
    super(status === 401 ? "Unauthorized" : "Forbidden");
    this.name = "StaffAuthError";
  }
}

/**
 * Server Action / Route Handler guard: throws StaffAuthError(401) when there
 * is no valid session for this restaurant, StaffAuthError(403) on a role mismatch.
 */
export async function requireStaffForAction(input: {
  slug: string;
  roles: readonly StaffRole[];
}): Promise<StaffIdentity> {
  const result = await authenticateStaff({ ...input, token: await readStaffToken() });
  if (result.ok) return result.identity;
  throw new StaffAuthError(result.reason === "role_forbidden" ? 403 : 401);
}
