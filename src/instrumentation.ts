/**
 * Runs once when a Next.js server instance starts. Validates env so a
 * misconfigured deployment fails fast instead of on the first request.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { getServerEnv } = await import("@/lib/env");
    getServerEnv();
  }
}
