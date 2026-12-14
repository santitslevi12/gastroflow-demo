import { randomBytes } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { connectDb, loadLocalEnv } from "../../scripts/lib/db";

export { connectDb, loadLocalEnv };

const noAuthPersistence = {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
} as const;

/** Client with the PUBLISHABLE key — what a browser / attacker has. */
export function anonClient(): SupabaseClient {
  const env = loadLocalEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, noAuthPersistence);
}

/** Client with the SECRET key — what server code uses. */
export function secretClient(): SupabaseClient {
  const env = loadLocalEnv();
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, noAuthPersistence);
}

export function randomSuffix(): string {
  return randomBytes(5).toString("hex");
}

/** A valid qr_token (22 chars base64url from a CSPRNG). */
export function randomQrToken(): string {
  return randomBytes(16).toString("base64url");
}
