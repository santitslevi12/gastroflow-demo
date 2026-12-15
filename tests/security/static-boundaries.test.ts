/**
 * Static checks on the source tree for the server-only data layer
 * (CLAUDE.md §3.1) and pinned versions (§2).
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { readSourceFiles } from "../helpers/source-files";

const files = readSourceFiles("src", [".ts", ".tsx", ".js", ".jsx", ".mjs"]);

function pathsContaining(pattern: RegExp): string[] {
  return files.filter((file) => pattern.test(file.content)).map((file) => file.path);
}

function firstStatement(content: string): string {
  return content
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("//") && !line.startsWith("/*") && !line.startsWith("*"))[0];
}

const SERVER_ONLY_IMPORT = /^import ["']server-only["'];?$/;

describe("key usage boundaries", () => {
  it("references the publishable key only in env.ts and realtime-client.ts", () => {
    expect(pathsContaining(/NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/)).toEqual([
      "src/lib/env.ts",
      "src/lib/supabase/realtime-client.ts",
    ]);
  });

  it("references the secret key only in env.ts and admin.ts", () => {
    expect(pathsContaining(/SUPABASE_SECRET_KEY/)).toEqual(["src/lib/env.ts", "src/lib/supabase/admin.ts"]);
  });

  it("creates Supabase clients only in admin.ts and realtime-client.ts", () => {
    expect(pathsContaining(/from ["']@supabase\/supabase-js["']/)).toEqual([
      "src/lib/supabase/admin.ts",
      "src/lib/supabase/realtime-client.ts",
    ]);
  });

  it("does not export the browser Supabase client itself", () => {
    const realtime = files.find((file) => file.path === "src/lib/supabase/realtime-client.ts");
    expect(realtime).toBeDefined();
    expect(realtime!.content).not.toMatch(/export\s+(const|let|function)\s+(realtimeClient|getRealtimeClient)\b/);
    // Code calls like `client.from(` / `x.rpc(` (doc comments mention them in backticks).
    expect(realtime!.content).not.toMatch(/\w\.(from|rpc)\(/);
  });
});

describe("server-only modules", () => {
  const serverOnly = files.filter(
    (file) =>
      file.path === "src/lib/supabase/admin.ts" ||
      file.path === "src/lib/realtime/emit.ts" ||
      file.path === "src/lib/kds/live-response.ts" ||
      file.path === "src/lib/waiter/live-response.ts" ||
      file.path.startsWith("src/lib/services/") ||
      file.path.startsWith("src/lib/auth/"),
  );

  it("includes admin.ts and both live-response modules", () => {
    const paths = serverOnly.map((file) => file.path);
    expect(paths).toContain("src/lib/supabase/admin.ts");
    expect(paths).toContain("src/lib/kds/live-response.ts");
    expect(paths).toContain("src/lib/waiter/live-response.ts");
  });

  it.each(serverOnly.map((file) => [file.path, file] as const))("%s starts with import 'server-only'", (_path, file) => {
    expect(firstStatement(file.content)).toMatch(SERVER_ONLY_IMPORT);
  });

  it("every module under src/lib/actions is a 'use server' module", () => {
    const actions = files.filter((file) => file.path.startsWith("src/lib/actions/"));
    expect(actions.length).toBeGreaterThan(0);
    for (const file of actions) {
      expect(firstStatement(file.content), file.path).toMatch(/^["']use server["'];?$/);
    }
  });

  it("client components never import server-only modules", () => {
    const offenders = files
      .filter((file) => /^\s*["']use client["']/m.test(file.content))
      .filter((file) =>
        /@\/lib\/(supabase\/admin|services|auth)\b|@\/lib\/realtime\/emit\b|@\/lib\/(kds|waiter)\/live-response\b/.test(
          file.content,
        ),
      )
      .map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});

/** A module specifier that reaches into the repo's scripts/ folder (relative, alias or bare). */
const IMPORTS_SCRIPTS =
  /(?:from\s+|import\s*\(\s*|require\s*\(\s*|import\s+)["'](?:(?:\.{1,2}\/)+(?:[^"']*\/)?|@\/\.\.\/|)scripts\//;

describe("scripts stay out of the app", () => {
  // Dev tools such as scripts/dev-approve-pending.ts (demo order approval) must
  // never be reachable from application code.
  it("no file under src/ imports from scripts/", () => {
    const offenders = files.filter((file) => IMPORTS_SCRIPTS.test(file.content)).map((file) => file.path);
    expect(offenders).toEqual([]);
  });

  it("the detector catches imports of scripts/", () => {
    const importsScripts = IMPORTS_SCRIPTS;
    expect(importsScripts.test(`import "scripts/lib/dev-approve";`)).toBe(true);
    expect(importsScripts.test(`import { x } from "@/../scripts/lib/dev-approve";`)).toBe(true);
    expect(importsScripts.test(`import { x } from "../../../scripts/lib/dev-approve";`)).toBe(true);
    expect(importsScripts.test(`const m = await import("../../scripts/dev-approve-pending");`)).toBe(true);
    expect(importsScripts.test(`import { x } from "@/lib/kds/board";`)).toBe(false);
  });
});

describe("pinned dependency versions", () => {
  const pkg = JSON.parse(readFileSync("package.json", "utf8")) as {
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  };
  const all = { ...pkg.dependencies, ...pkg.devDependencies };

  it.each(Object.entries(all))("%s is pinned to an exact version", (_name, version) => {
    expect(version).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
  });
});
