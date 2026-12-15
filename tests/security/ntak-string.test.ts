/**
 * CLAUDE.md §1: the string "NTAK" may appear only in the footer of the
 * "Pénztári átadólap" — nowhere else in UI, routes, or names under src/.
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hu } from "@/lib/i18n/hu";
import { readSourceFiles } from "../helpers/source-files";

const FOOTER =
  "Tájékoztató pénztári átadólap. Nem minősül nyugtának, számlának vagy hivatalos NTAK-bizonylatnak — a meglévő pénztárgépben történő rögzítést segíti.";

describe("NTAK appears only in the handover footer", () => {
  it("the footer string is verbatim", () => {
    expect(hu.handover.footer).toBe(FOOTER);
  });

  it("occurs exactly once in src/, inside that footer", () => {
    const files = readSourceFiles("src", [".ts", ".tsx", ".js", ".jsx", ".css", ".json", ".md", ".mdx"]);
    const hits = files.flatMap((file) =>
      [...file.content.matchAll(/NTAK/gi)].map((match) => ({ path: file.path, index: match.index ?? 0, content: file.content })),
    );
    expect(hits.map((hit) => hit.path)).toEqual(["src/lib/i18n/hu.ts"]);
    const [hit] = hits;
    const start = hit.content.lastIndexOf('"', hit.index);
    const end = hit.content.indexOf('"', hit.index);
    expect(hit.content.slice(start + 1, end)).toBe(FOOTER);
  });

  it("no route, file or folder name under src/ contains it", () => {
    const names = readdirSync(join(process.cwd(), "src"), { recursive: true }).map(String);
    expect(names.filter((name) => /ntak/i.test(name))).toEqual([]);
  });
});
