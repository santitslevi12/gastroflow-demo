/** EU-14 allergen codes (CLAUDE.md §5.6) with HU/EN labels. */
export const ALLERGEN_CODES = [
  "gluten",
  "crustaceans",
  "eggs",
  "fish",
  "peanuts",
  "soybeans",
  "milk",
  "nuts",
  "celery",
  "mustard",
  "sesame",
  "sulphites",
  "lupin",
  "molluscs",
] as const;

export type AllergenCode = (typeof ALLERGEN_CODES)[number];

export function isAllergenCode(value: string): value is AllergenCode {
  return (ALLERGEN_CODES as readonly string[]).includes(value);
}

export const allergenLabels: Record<"hu" | "en", Record<AllergenCode, string>> = {
  hu: {
    gluten: "Glutén",
    crustaceans: "Rákfélék",
    eggs: "Tojás",
    fish: "Hal",
    peanuts: "Földimogyoró",
    soybeans: "Szója",
    milk: "Tej",
    nuts: "Diófélék",
    celery: "Zeller",
    mustard: "Mustár",
    sesame: "Szezámmag",
    sulphites: "Kén-dioxid és szulfitok",
    lupin: "Csillagfürt",
    molluscs: "Puhatestűek",
  },
  en: {
    gluten: "Gluten",
    crustaceans: "Crustaceans",
    eggs: "Eggs",
    fish: "Fish",
    peanuts: "Peanuts",
    soybeans: "Soybeans",
    milk: "Milk",
    nuts: "Tree nuts",
    celery: "Celery",
    mustard: "Mustard",
    sesame: "Sesame",
    sulphites: "Sulphites",
    lupin: "Lupin",
    molluscs: "Molluscs",
  },
};
