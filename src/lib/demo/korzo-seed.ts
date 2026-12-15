/**
 * Korzó Bisztró demo seed data (pure data + deterministic ids). Shared by
 * `scripts/seed.ts` (npm run db:seed) and the demo reset (src/lib/services/demo.ts),
 * so both always restore the same state.
 */
import { createHash } from "node:crypto";

/** The demo tenant is resolved ONLY by this server-side constant (never by client input). */
export const DEMO_RESTAURANT_SLUG = "korzo-bisztro";

export type Allergen =
  | "gluten" | "crustaceans" | "eggs" | "fish" | "peanuts" | "soybeans" | "milk"
  | "nuts" | "celery" | "mustard" | "sesame" | "sulphites" | "lupin" | "molluscs";

export interface OptionSeed {
  key: string;
  hu: string;
  en: string;
  delta?: number;
  allergens?: Allergen[];
}

export interface GroupSeed {
  key: string;
  hu: string;
  en: string;
  min: number;
  max: number;
  options: OptionSeed[];
}

export interface ItemSeed {
  key: string;
  hu: string;
  en: string;
  descHu: string;
  descEn: string;
  price: number;
  vat: 5 | 27;
  allergens: Allergen[];
  groups?: GroupSeed[];
}

export interface CategorySeed {
  key: string;
  hu: string;
  en: string;
  station: "kitchen" | "bar";
  course: "drink" | "starter" | "main" | "dessert";
  items: ItemSeed[];
}

export const RESTAURANT = {
  slug: DEMO_RESTAURANT_SLUG,
  name: "Korzó Bisztró",
  orderingMode: "waiter_approval",
  serviceFeePct: 10,
} as const;

// Demo PINs (CLAUDE.md §3.4: the trivial-PIN rule is exempted for this demo seed only).
export const STAFF = [
  { key: "admin", name: "Admin", role: "admin", pin: "1111" },
  { key: "waiter", name: "Pincér", role: "waiter", pin: "2222" },
  { key: "kitchen", name: "Konyha", role: "kitchen", pin: "3333" },
  { key: "bar", name: "Bár", role: "bar", pin: "4444" },
] as const;

export const TABLES = [
  { number: 1, zone: "Belső tér", capacity: 2 },
  { number: 2, zone: "Belső tér", capacity: 2 },
  { number: 3, zone: "Belső tér", capacity: 4 },
  { number: 4, zone: "Belső tér", capacity: 4 },
  { number: 5, zone: "Belső tér", capacity: 6 },
  { number: 6, zone: "Terasz", capacity: 4 },
  { number: 7, zone: "Terasz", capacity: 4 },
  { number: 8, zone: "Terasz", capacity: 2 },
] as const;

export const DEMO_SESSION_PIN = "4821";

const SIDE_OPTIONS: OptionSeed[] = [
  { key: "parsley-potatoes", hu: "Petrezselymes burgonya", en: "Parsley potatoes", allergens: ["milk"] },
  { key: "fries", hu: "Hasábburgonya", en: "French fries" },
  { key: "rice", hu: "Párolt rizs", en: "Steamed rice" },
  { key: "salad", hu: "Vegyes saláta", en: "Mixed salad", delta: 300, allergens: ["mustard"] },
];

// VAT: 5% for food and drinks made on site; 27% for alcohol and bottled drinks.
export const MENU: CategorySeed[] = [
  {
    key: "starters",
    hu: "Előételek & levesek",
    en: "Starters & soups",
    station: "kitchen",
    course: "starter",
    items: [
      {
        key: "goulash",
        hu: "Gulyásleves",
        en: "Goulash soup",
        descHu: "Marhahúsos gulyás csipetkével, friss kenyérrel.",
        descEn: "Beef goulash with pinched noodles and fresh bread.",
        price: 3290,
        vat: 5,
        allergens: ["gluten", "eggs", "celery"],
      },
      {
        key: "sour-cherry-soup",
        hu: "Hideg meggyleves",
        en: "Chilled sour cherry soup",
        descHu: "Tejszínes, fahéjas meggyleves, hidegen tálalva.",
        descEn: "Creamy sour cherry soup with cinnamon, served cold.",
        price: 2690,
        vat: 5,
        allergens: ["gluten", "milk"],
      },
      {
        key: "hortobagyi",
        hu: "Hortobágyi palacsinta",
        en: "Hortobágy pancake",
        descHu: "Csirkehúsos palacsinta paprikás tejfölös mártással.",
        descEn: "Pancake filled with chicken in a paprika sour cream sauce.",
        price: 3490,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
      },
      {
        key: "beetroot-salad",
        hu: "Céklasaláta kecskesajttal",
        en: "Beetroot salad with goat cheese",
        descHu: "Sült cékla, kecskesajt, dió, mustáros vinaigrette.",
        descEn: "Roasted beetroot, goat cheese, walnuts, mustard vinaigrette.",
        price: 3290,
        vat: 5,
        allergens: ["milk", "nuts", "mustard"],
      },
    ],
  },
  {
    key: "mains",
    hu: "Főételek",
    en: "Main courses",
    station: "kitchen",
    course: "main",
    items: [
      {
        key: "chicken-paprikash",
        hu: "Csirkepaprikás galuskával",
        en: "Chicken paprikash with dumplings",
        descHu: "Csirkecomb paprikás tejfölös mártásban, házi galuskával.",
        descEn: "Chicken thigh in paprika sour cream sauce with homemade dumplings.",
        price: 5490,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
      },
      {
        key: "pork-schnitzel",
        hu: "Rántott sertésszelet",
        en: "Breaded pork cutlet",
        descHu: "Panírozott sertéskaraj választható körettel.",
        descEn: "Breaded pork loin with a side of your choice.",
        price: 5290,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
        groups: [
          { key: "side", hu: "Köret", en: "Side", min: 1, max: 1, options: SIDE_OPTIONS },
          {
            key: "sauce",
            hu: "Extra mártás",
            en: "Extra sauce",
            min: 0,
            max: 1,
            options: [
              { key: "tartar", hu: "Tartármártás", en: "Tartar sauce", delta: 450, allergens: ["eggs", "mustard"] },
            ],
          },
        ],
      },
      {
        key: "pike-perch",
        hu: "Grillezett fogas",
        en: "Grilled pike-perch",
        descHu: "Fogasfilé citromos vajjal, választható körettel.",
        descEn: "Pike-perch fillet with lemon butter and a side of your choice.",
        price: 7490,
        vat: 5,
        allergens: ["fish", "milk"],
        groups: [{ key: "side", hu: "Köret", en: "Side", min: 1, max: 1, options: SIDE_OPTIONS }],
      },
      {
        key: "beef-steak",
        hu: "Bélszínsteak",
        en: "Beef tenderloin steak",
        descHu: "200 g bélszín steakburgonyával és grillezett zöldségekkel.",
        descEn: "200 g beef tenderloin with steak fries and grilled vegetables.",
        price: 9890,
        vat: 5,
        allergens: [],
        groups: [
          {
            key: "doneness",
            hu: "Sütési fok",
            en: "Doneness",
            min: 1,
            max: 1,
            options: [
              { key: "rare", hu: "Angolosan", en: "Rare" },
              { key: "medium", hu: "Közepesen átsütve", en: "Medium" },
              { key: "well-done", hu: "Jól átsütve", en: "Well done" },
            ],
          },
          {
            key: "sauce",
            hu: "Extra mártás",
            en: "Extra sauce",
            min: 0,
            max: 1,
            options: [
              { key: "pepper", hu: "Borsmártás", en: "Pepper sauce", delta: 690, allergens: ["milk"] },
              { key: "garlic-butter", hu: "Fokhagymás vaj", en: "Garlic butter", delta: 390, allergens: ["milk"] },
            ],
          },
        ],
      },
      {
        key: "mushroom-paprikash",
        hu: "Gombapaprikás galuskával",
        en: "Mushroom paprikash with dumplings",
        descHu: "Erdei gombák paprikás tejfölös mártásban, házi galuskával. Vegetáriánus.",
        descEn: "Forest mushrooms in paprika sour cream sauce with homemade dumplings. Vegetarian.",
        price: 4690,
        vat: 5,
        allergens: ["gluten", "eggs", "milk"],
      },
    ],
  },
  {
    key: "desserts",
    hu: "Desszertek",
    en: "Desserts",
    station: "kitchen",
    course: "dessert",
    items: [
      {
        key: "somloi",
        hu: "Somlói galuska",
        en: "Somló sponge trifle",
        descHu: "Piskóta, vaníliakrém, csokoládéöntet, dió és tejszínhab.",
        descEn: "Sponge cake, vanilla cream, chocolate sauce, walnuts and whipped cream.",
        price: 2490,
        vat: 5,
        allergens: ["gluten", "eggs", "milk", "nuts"],
      },
      {
        key: "gundel-pancake",
        hu: "Gundel palacsinta",
        en: "Gundel pancake",
        descHu: "Diókrémmel töltött palacsinta étcsokoládé-mártással.",
        descEn: "Pancake filled with walnut cream, served with dark chocolate sauce.",
        price: 2890,
        vat: 5,
        allergens: ["gluten", "eggs", "milk", "nuts"],
      },
    ],
  },
  {
    key: "soft-drinks",
    hu: "Üdítők & kávék",
    en: "Soft drinks & coffee",
    station: "bar",
    course: "drink",
    items: [
      {
        key: "lemonade",
        hu: "Házi limonádé 0,4 l",
        en: "Homemade lemonade 0.4 l",
        descHu: "Frissen facsart citrom szódával.",
        descEn: "Freshly squeezed lemon topped with soda.",
        price: 1490,
        vat: 5,
        allergens: [],
        groups: [
          {
            key: "flavour",
            hu: "Íz",
            en: "Flavour",
            min: 1,
            max: 1,
            options: [
              { key: "lemon-mint", hu: "Citrom–menta", en: "Lemon and mint" },
              { key: "elderflower", hu: "Bodza", en: "Elderflower" },
              { key: "raspberry", hu: "Málna", en: "Raspberry" },
            ],
          },
        ],
      },
      {
        key: "cappuccino",
        hu: "Cappuccino",
        en: "Cappuccino",
        descHu: "Dupla eszpresszó habosított tejjel.",
        descEn: "Double espresso with steamed milk.",
        price: 990,
        vat: 5,
        allergens: [],
        groups: [
          {
            key: "milk",
            hu: "Tej",
            en: "Milk",
            min: 1,
            max: 1,
            options: [
              { key: "cow", hu: "Tehéntej", en: "Cow's milk", allergens: ["milk"] },
              { key: "lactose-free", hu: "Laktózmentes tej", en: "Lactose-free milk", allergens: ["milk"] },
              { key: "oat", hu: "Zabital", en: "Oat drink", delta: 200, allergens: ["gluten"] },
            ],
          },
        ],
      },
      {
        key: "sparkling-water",
        hu: "Szénsavas ásványvíz 0,75 l",
        en: "Sparkling mineral water 0.75 l",
        descHu: "Palackozott.",
        descEn: "Bottled.",
        price: 1290,
        vat: 27,
        allergens: [],
      },
    ],
  },
  {
    key: "wine-beer",
    hu: "Borok & sörök",
    en: "Wines & beers",
    station: "bar",
    course: "drink",
    items: [
      {
        key: "egri-bikaver",
        hu: "Egri Bikavér",
        en: "Egri Bikavér red wine",
        descHu: "Száraz vörösbor Egerből.",
        descEn: "Dry red blend from Eger.",
        price: 1290,
        vat: 27,
        allergens: ["sulphites"],
        groups: [
          {
            key: "serving",
            hu: "Kiszerelés",
            en: "Serving",
            min: 1,
            max: 1,
            options: [
              { key: "1dl", hu: "1 dl", en: "100 ml" },
              { key: "2dl", hu: "2 dl", en: "200 ml", delta: 1290 },
            ],
          },
        ],
      },
      {
        key: "draught-lager",
        hu: "Csapolt világos sör",
        en: "Draught lager",
        descHu: "Magyar kézműves láger.",
        descEn: "Hungarian craft lager.",
        price: 1690,
        vat: 27,
        allergens: ["gluten"],
        groups: [
          {
            key: "serving",
            hu: "Kiszerelés",
            en: "Serving",
            min: 1,
            max: 1,
            options: [
              { key: "05l", hu: "0,5 l", en: "0.5 l" },
              { key: "03l", hu: "0,3 l", en: "0.3 l", delta: -600 },
            ],
          },
        ],
      },
    ],
  },
];

/** Deterministic UUID (version-5 layout over SHA-256) for a seed row. */
export function seedId(restaurantId: string, key: string): string {
  const bytes = createHash("sha256").update(`gastroflow-seed:${restaurantId}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
