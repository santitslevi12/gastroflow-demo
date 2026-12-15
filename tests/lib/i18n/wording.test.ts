import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const I18N = path.resolve(__dirname, "../../../src/lib/i18n");

describe("UI wording", () => {
  it('uses the standard Hungarian cancel label "Mégse", never "Mégsem"', () => {
    const files = readdirSync(I18N).filter((name) => /\.tsx?$/.test(name));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const source = readFileSync(path.join(I18N, file), "utf8");
      expect(source.includes("Mégsem"), `${file} contains "Mégsem"`).toBe(false);
    }
  });
});
