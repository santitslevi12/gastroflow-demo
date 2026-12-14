"use server";

import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { clientIpFromHeaders } from "@/lib/auth/client-ip";
import { clearStaffCookie, readStaffToken, setStaffCookie } from "@/lib/auth/guards";
import { loginWithPin } from "@/lib/auth/login";
import { roleHomePath, staffLoginPath } from "@/lib/auth/roles";
import { revokeSessionByToken } from "@/lib/auth/session";
import { hu } from "@/lib/i18n/hu";
import { slugSchema, staffLoginInputSchema } from "@/lib/validation/auth";

/** State returned to the PIN pad (CLAUDE.md §3.4). Messages are Hungarian UI copy. */
export type StaffLoginState = { status: "idle" } | { status: "error"; message: string; attempt: number };

let attemptCounter = 0;

function errorState(message: string): StaffLoginState {
  attemptCounter = (attemptCounter + 1) % 1_000_000;
  return { status: "error", message, attempt: attemptCounter };
}

export async function staffLoginAction(
  slug: string,
  _previous: StaffLoginState,
  formData: FormData,
): Promise<StaffLoginState> {
  const parsed = staffLoginInputSchema.safeParse({ slug, pin: formData.get("pin") });
  if (!parsed.success) {
    if (!slugSchema.safeParse(slug).success) notFound();
    return errorState(hu.staffLogin.invalidPin);
  }

  let destination: string;
  try {
    const ip = clientIpFromHeaders(await headers());
    const result = await loginWithPin({ slug: parsed.data.slug, pin: parsed.data.pin, ip });
    if (!result.ok) {
      switch (result.reason) {
        case "invalid_pin":
          return errorState(hu.staffLogin.invalidPin);
        case "rate_limited":
          return errorState(hu.staffLogin.rateLimited(Math.ceil(result.retryAfterSeconds / 60)));
        case "restaurant_not_found":
          return errorState(hu.staffLogin.restaurantNotFound);
      }
    }

    // One browser, one staff session: retire the previous cookie's session.
    const previousToken = await readStaffToken();
    if (previousToken) await revokeSessionByToken(previousToken);
    await setStaffCookie(result.token, result.expiresAt);
    destination = roleHomePath(parsed.data.slug, result.role);
  } catch (error) {
    console.error("staffLoginAction failed", error instanceof Error ? error.message : "unknown error");
    return errorState(hu.staffLogin.unexpected);
  }
  redirect(destination);
}

export async function staffLogoutAction(slug: string): Promise<void> {
  const token = await readStaffToken();
  if (token) await revokeSessionByToken(token);
  await clearStaffCookie();
  redirect(slugSchema.safeParse(slug).success ? staffLoginPath(slug) : "/");
}
