import { describe, expect, it } from "vitest";
import { DEMO_RESTAURANT_SLUG } from "@/lib/demo/korzo-seed";
import { slugProblem, suggestSlug } from "@/lib/demo/slug";

describe("sandbox slugs", () => {
  it("suggests a slug from a Hungarian name", () => {
    expect(suggestSlug("Korzó Bisztró & Bár")).toBe("korzo-bisztro-bar");
    expect(suggestSlug("  Öreg Halász  ")).toBe("oreg-halasz");
    expect(suggestSlug("Ű".repeat(50))).toHaveLength(40);
    expect(suggestSlug("!!!")).toBe("");
  });

  it("accepts valid slugs and rejects bad formats and reserved names", () => {
    expect(slugProblem("teszt-kifozde")).toBeNull();
    for (const bad of ["ab", "Nagybetu", "-elejen", "vegen-", "dupla--kotojel", "szóköz van", "a".repeat(41)]) {
      expect(slugProblem(bad), bad).toBe("format");
    }
    for (const reserved of [DEMO_RESTAURANT_SLUG, "korzo-bisztro", "admin", "api", "demo"]) {
      expect(slugProblem(reserved), reserved).toBe("reserved");
    }
  });
});
