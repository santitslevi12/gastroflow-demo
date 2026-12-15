"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { clientIpFromHeaders } from "@/lib/auth/client-ip";
import { readStaffToken, setStaffCookie } from "@/lib/auth/guards";
import { roleHomePath } from "@/lib/auth/roles";
import { revokeSessionByToken } from "@/lib/auth/session";
import { createSandbox, demoQuickLogin, resetDemo, type SandboxCode } from "@/lib/services/demo";
import { demoQuickLoginInputSchema, demoResetInputSchema, sandboxInputSchema } from "@/lib/validation/demo";

/**
 * Landing-page demo actions (Phase 5). Inputs carry no restaurant identifier:
 * the demo tenant is resolved by the server-side constant slug only, and the
 * strict schemas reject any extra field.
 */

export type DemoActionFailure =
  | { ok: false; code: "invalid_input" | "unavailable" | "unexpected" }
  | { ok: false; code: "rate_limited"; retryAfterSeconds: number };

export type DemoResetActionResult = { ok: true } | DemoActionFailure;

export type SandboxActionResult =
  | { ok: true; slug: string; name: string; table1Path: string; expiresAt: string }
  | DemoActionFailure
  | { ok: false; code: Exclude<SandboxCode, "rate_limited"> };

async function clientIp(): Promise<string> {
  return clientIpFromHeaders(await headers());
}

/** Signs in as the demo tenant's staff member of `role` and redirects to that surface. */
export async function demoQuickLoginAction(input: unknown): Promise<DemoActionFailure> {
  const parsed = demoQuickLoginInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };

  let destination: string;
  try {
    const result = await demoQuickLogin(parsed.data.role, await clientIp());
    if (!result.ok) return result;
    const previousToken = await readStaffToken();
    if (previousToken) await revokeSessionByToken(previousToken);
    await setStaffCookie(result.token, result.expiresAt);
    destination = roleHomePath(result.slug, result.role);
  } catch (error) {
    console.error("demoQuickLoginAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, code: "unexpected" };
  }
  redirect(destination);
}

export async function resetDemoAction(input: unknown): Promise<DemoResetActionResult> {
  const parsed = demoResetInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  try {
    return await resetDemo(await clientIp());
  } catch (error) {
    console.error("resetDemoAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, code: "unexpected" };
  }
}

export async function createSandboxAction(input: unknown): Promise<SandboxActionResult> {
  const parsed = sandboxInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  try {
    const result = await createSandbox(parsed.data, await clientIp());
    if (result.ok) return result;
    if (result.code === "rate_limited") {
      return { ok: false, code: "rate_limited", retryAfterSeconds: result.retryAfterSeconds ?? 60 };
    }
    return { ok: false, code: result.code };
  } catch (error) {
    console.error("createSandboxAction failed", error instanceof Error ? error.message : "unknown error");
    return { ok: false, code: "unexpected" };
  }
}
