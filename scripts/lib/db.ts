import { resolve } from "node:path";
import { config } from "dotenv";
import postgres from "postgres";
import { getScriptEnv, type ScriptEnv } from "../../src/lib/env";

/**
 * Shared helpers for scripts and integration tests: load `.env.local`,
 * validate it, and open a direct Postgres connection via SUPABASE_DB_URL
 * (session pooler). Never logs the connection string.
 */

let envLoaded = false;

export function loadLocalEnv(): ScriptEnv {
  if (!envLoaded) {
    config({ path: resolve(process.cwd(), ".env.local"), quiet: true });
    envLoaded = true;
  }
  return getScriptEnv();
}

function isLocalHost(dbUrl: string): boolean {
  try {
    const host = new URL(dbUrl).hostname;
    return host === "localhost" || host === "127.0.0.1" || host === "::1";
  } catch {
    return false;
  }
}

export function connectDb(options: { max?: number } = {}) {
  const env = loadLocalEnv();
  return postgres(env.SUPABASE_DB_URL, {
    max: options.max ?? 1,
    ssl: isLocalHost(env.SUPABASE_DB_URL) ? false : "require",
    onnotice: () => {},
    connect_timeout: 20,
  });
}

export type Db = ReturnType<typeof connectDb>;
