import { z } from "zod";

/**
 * Environment validation (CLAUDE.md §2).
 *
 * - `publicEnv` holds only NEXT_PUBLIC_* values. They are referenced statically
 *   so Next.js can inline them into client bundles.
 * - `getServerEnv()` validates server-only secrets lazily and refuses to run in
 *   a browser. It is called at startup from `src/instrumentation.ts`.
 * - `getScriptEnv()` adds SUPABASE_DB_URL for migrate/seed scripts and tests.
 *
 * Error messages list variable names only, never values.
 */

const publicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
  NEXT_PUBLIC_APP_URL: z.url(),
});

const serverEnvSchema = publicEnvSchema
  .extend({
    SUPABASE_SECRET_KEY: z.string().min(20),
    APP_SECRET: z.string().min(32, "must be at least 32 characters"),
  })
  .refine((env) => env.SUPABASE_SECRET_KEY !== env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
    path: ["SUPABASE_SECRET_KEY"],
    message: "must differ from the publishable key",
  })
  .refine((env) => !env.SUPABASE_SECRET_KEY.startsWith("sb_publishable_"), {
    path: ["SUPABASE_SECRET_KEY"],
    message: "looks like a publishable key",
  });

const scriptEnvSchema = serverEnvSchema.and(
  z.object({
    SUPABASE_DB_URL: z
      .string()
      .regex(/^postgres(ql)?:\/\//, "must be a postgres:// connection string"),
  }),
);

export type PublicEnv = z.infer<typeof publicEnvSchema>;
export type ServerEnv = z.infer<typeof serverEnvSchema>;
export type ScriptEnv = z.infer<typeof scriptEnvSchema>;

function formatIssues(scope: string, error: z.ZodError): Error {
  const lines = error.issues.map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`);
  return new Error(`Invalid ${scope} environment variables:\n${lines.join("\n")}`);
}

function parseOrThrow<T>(scope: string, schema: z.ZodType<T>, input: unknown): T {
  const result = schema.safeParse(input);
  if (!result.success) throw formatIssues(scope, result.error);
  return result.data;
}

let cachedPublicEnv: PublicEnv | undefined;

/** Public (browser-safe) env. */
export function getPublicEnv(): PublicEnv {
  cachedPublicEnv ??= parseOrThrow("public", publicEnvSchema, {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    NEXT_PUBLIC_APP_URL: process.env.NEXT_PUBLIC_APP_URL,
  });
  return cachedPublicEnv;
}

let cachedServerEnv: ServerEnv | undefined;

/** Server-only env. Throws when called in a browser. */
export function getServerEnv(): ServerEnv {
  if (typeof window !== "undefined") {
    throw new Error("getServerEnv() must not be called in the browser.");
  }
  cachedServerEnv ??= parseOrThrow("server", serverEnvSchema, process.env);
  return cachedServerEnv;
}

/** Env for scripts and integration tests (adds SUPABASE_DB_URL). */
export function getScriptEnv(): ScriptEnv {
  if (typeof window !== "undefined") {
    throw new Error("getScriptEnv() must not be called in the browser.");
  }
  return parseOrThrow("script", scriptEnvSchema, process.env);
}
