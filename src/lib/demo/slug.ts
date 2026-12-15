/**
 * Sandbox slugs: `^[a-z0-9-]{3,40}$` (same rule as restaurants.slug) plus a
 * reserved list, so a sandbox can never look like the demo tenant or a route.
 */
import { DEMO_RESTAURANT_SLUG } from "./korzo-seed";

export const SLUG_RE = /^[a-z0-9-]{3,40}$/;

export const RESERVED_SLUGS: readonly string[] = [
  "korzo-bisztro",
  "korzo",
  "demo",
  "admin",
  "api",
  "app",
  "www",
  "static",
  "assets",
  "login",
  "staff",
  "gastroflow",
  "test",
  "sandbox",
  "new",
  "help",
  "support",
];

/** "Korzó Bisztró & Bár" → "korzo-bisztro-bar" (accents folded, at most 40 chars). */
export function suggestSlug(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40)
    .replace(/-+$/g, "");
}

export type SlugProblem = "format" | "reserved";

export function slugProblem(slug: string): SlugProblem | null {
  if (!SLUG_RE.test(slug) || slug.startsWith("-") || slug.endsWith("-") || slug.includes("--")) return "format";
  if (RESERVED_SLUGS.includes(slug) || slug === DEMO_RESTAURANT_SLUG) return "reserved";
  return null;
}
