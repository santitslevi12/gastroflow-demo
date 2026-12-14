/**
 * Guards the design-system hard bans (CLAUDE.md §8) across src/.
 */
import { describe, expect, it } from "vitest";
import { readSourceFiles } from "../helpers/source-files";

const files = readSourceFiles("src", [".ts", ".tsx", ".css"]);

const COLOR_NAMES =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|black|white|transparent|primary|secondary|accent|muted|background|foreground";

const BANS: { name: string; pattern: RegExp }[] = [
  { name: "gradient utilities", pattern: /\bbg-(linear|radial|conic|gradient)-/ },
  { name: "gradient color stops", pattern: new RegExp(`(?<![\\w-])(from|via|to)-(${COLOR_NAMES})\\b`) },
  { name: "CSS gradients", pattern: /\b(linear|radial|conic)-gradient\(/ },
  { name: "purple-family colors", pattern: /\b(purple|violet|indigo|fuchsia)\b/i },
  { name: "heavy shadows", pattern: /\bshadow-(md|lg|xl|2xl)\b/ },
  { name: "glassmorphism", pattern: /\bbackdrop-blur/ },
  { name: "emoji", pattern: /\p{Extended_Pictographic}/u },
];

describe("anti-slop design bans", () => {
  it("scans the source tree", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(BANS)("no $name in src/", ({ pattern }) => {
    const offenders = files.filter((file) => pattern.test(file.content)).map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});
