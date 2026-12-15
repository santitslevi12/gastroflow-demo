/**
 * Guards against mojibake in src/: UTF-8 text that was decoded with a legacy
 * code page (Windows-1252 / Latin-1 or Windows-1250) and saved again, which
 * turns Hungarian letters such as "é", "ő" into sequences like "Ã©", "Å‘" or
 * "Ă©". Also rejects U+FFFD replacement characters and byte-order marks.
 *
 * Patterns are written as escapes so this file never contains them itself.
 */
import { describe, expect, it } from "vitest";
import { readSourceFiles } from "../helpers/source-files";

const files = readSourceFiles("src", [".ts", ".tsx", ".css", ".js", ".mjs", ".json", ".md", ".sql"]);

const PATTERNS: { name: string; pattern: RegExp }[] = [
  { name: "U+00C3 (Ã, Latin-1 lead byte of á/é/í/ó/ö/ú/ü)", pattern: /Ã/ },
  { name: "U+00C5 (Å, Latin-1 lead byte of ő/ű)", pattern: /Å/ },
  { name: "U+00C2 (Â, Latin-1 lead byte of nbsp/·/×)", pattern: /Â/ },
  { name: "U+00E2 U+20AC (â€, Windows-1252 dashes/quotes)", pattern: /â€/ },
  { name: "U+0102 (Ă, Windows-1250 lead byte of á/é/í/ó/ö/ú/ü)", pattern: /Ă/ },
  { name: "U+0139 (Ĺ, Windows-1250 lead byte of ő/ű)", pattern: /Ĺ/ },
  { name: "U+FFFD replacement character", pattern: /�/ },
  { name: "U+FEFF byte-order mark", pattern: /﻿/ },
];

/** Re-decodes UTF-8 bytes as a single-byte code page (the PowerShell bug). */
function garble(text: string, encoding: "windows-1252" | "windows-1250"): string {
  return new TextDecoder(encoding).decode(new TextEncoder().encode(text));
}

const HUNGARIAN = "áéíóöőúüű ÁÉÍÓÖŐÚÜŰ · × — „”";

describe("source encoding (no mojibake)", () => {
  it("scans the source tree", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("does not flag correct Hungarian text", () => {
    for (const { pattern } of PATTERNS) expect(pattern.test(HUNGARIAN)).toBe(false);
  });

  it.each(["windows-1252", "windows-1250"] as const)("detects Hungarian text garbled through %s", (encoding) => {
    const garbled = garble(HUNGARIAN, encoding);
    expect(PATTERNS.some(({ pattern }) => pattern.test(garbled))).toBe(true);
  });

  it.each(PATTERNS)("no $name in src/", ({ pattern }) => {
    const offenders = files.filter((file) => pattern.test(file.content)).map((file) => file.path);
    expect(offenders).toEqual([]);
  });
});
