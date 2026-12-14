/**
 * Demo seed (idempotent): `npm run db:seed`.
 *
 * Creates/refreshes the demo tenant "Korzó Bisztró" (is_demo = true): staff
 * with the documented demo PINs, 8 tables with stable CSPRNG QR tokens, the
 * menu (categories, items, modifiers) and one open, QR-enabled session on
 * Table 1. Re-running never duplicates rows:
 *   - the restaurant is upserted on its slug;
 *   - staff, categories, items, modifier groups/options use deterministic
 *     UUIDs derived from (restaurant id, stable key) and are upserted by id;
 *   - tables are upserted on (restaurant_id, number) and keep their qr_token;
 *   - the Table 1 session is reused while it is live.
 *
 * Runs with `tsx --conditions=react-server` so the real `hashPin` (which
 * imports 'server-only') can be reused. Never logs connection strings.
 */
import { createHash, randomBytes } from "node:crypto";
import { hashPin, verifyPin } from "../src/lib/auth/pin";
import { connectDb, loadLocalEnv } from "./lib/db";

type Allergen =
  | "gluten" | "crustaceans" | "eggs" | "fish" | "peanuts" | "soybeans" | "milk"
  | "nuts" | "celery" | "mustard" | "sesame" | "sulphites" | "lupin" | "molluscs";

interface OptionSeed {
  key: string;
  hu: string;
  en: string;
  delta?: number;
  allergens?: Allergen[];
}

interface GroupSeed {
  key: string;
  hu: string;
  en: string;
  min: number;
  max: number;
  options: OptionSeed[];
}

interface ItemSeed {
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

interface CategorySeed {
  key: string;
  hu: string;
  en: string;
  station: "kitchen" | "bar";
  course: "drink" | "starter" | "main" | "dessert";
  items: ItemSeed[];
}

const RESTAURANT = {
  slug: "korzo-bisztro",
  name: "Korzó Bisztró",
  orderingMode: "waiter_approval",
  serviceFeePct: 10,
} as const;

// Demo PINs (CLAUDE.md §3.4: the trivial-PIN rule is exempted for this demo seed only).
const STAFF = [
  { key: "admin", name: "Admin", role: "admin", pin: "1111" },
  { key: "waiter", name: "Pincér", role: "waiter", pin: "2222" },
  { key: "kitchen", name: "Konyha", role: "kitchen", pin: "3333" },
  { key: "bar", name: "Bár", role: "bar", pin: "4444" },
] as const;

const TABLES = [
  { number: 1, zone: "Belső tér", capacity: 2 },
  { number: 2, zone: "Belső tér", capacity: 2 },
  { number: 3, zone: "Belső tér", capacity: 4 },
  { number: 4, zone: "Belső tér", capacity: 4 },
  { number: 5, zone: "Belső tér", capacity: 6 },
  { number: 6, zone: "Terasz", capacity: 4 },
  { number: 7, zone: "Terasz", capacity: 4 },
  { number: 8, zone: "Terasz", capacity: 2 },
] as const;

const DEMO_SESSION_PIN = "4821";

const SIDE_OPTIONS: OptionSeed[] = [
  { key: "parsley-potatoes", hu: "Petrezselymes burgonya", en: "Parsley potatoes", allergens: ["milk"] },
  { key: "fries", hu: "Hasábburgonya", en: "French fries" },
  { key: "rice", hu: "Párolt rizs", en: "Steamed rice" },
  { key: "salad", hu: "Vegyes saláta", en: "Mixed salad", delta: 300, allergens: ["mustard"] },
];

// VAT: 5% for food and drinks made on site; 27% for alcohol and bottled drinks.
const MENU: CategorySeed[] = [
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
function seedId(restaurantId: string, key: string): string {
  const bytes = createHash("sha256").update(`gastroflow-seed:${restaurantId}:${key}`).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function newQrToken(): string {
  return randomBytes(24).toString("base64url"); // 32 chars
}

async function main() {
  const env = loadLocalEnv();
  const sql = connectDb();
  let itemCount = 0;
  let groupCount = 0;

  try {
    const { restaurantId, table1Token } = await sql.begin(async (tx) => {
      const [restaurant] = await tx<{ id: string }[]>`
        insert into public.restaurants (slug, name, ordering_mode, service_fee_pct, is_demo, expires_at)
        values (${RESTAURANT.slug}, ${RESTAURANT.name}, ${RESTAURANT.orderingMode}, ${RESTAURANT.serviceFeePct}, true, null)
        on conflict (slug) do update
          set name = excluded.name,
              ordering_mode = excluded.ordering_mode,
              service_fee_pct = excluded.service_fee_pct,
              is_demo = true,
              expires_at = null
        returning id
      `;
      const rid = restaurant.id;

      // Staff: keep an existing hash when it still matches the demo PIN.
      const staffIds = new Map<string, string>();
      for (const member of STAFF) {
        const id = seedId(rid, `staff:${member.key}`);
        staffIds.set(member.key, id);
        const [existing] = await tx<{ pin_hash: string }[]>`
          select pin_hash from public.staff_users where id = ${id} and restaurant_id = ${rid}
        `;
        if (!existing) {
          await tx`
            insert into public.staff_users (id, restaurant_id, name, role, pin_hash, is_active)
            values (${id}, ${rid}, ${member.name}, ${member.role}, ${await hashPin(member.pin)}, true)
          `;
          continue;
        }
        await tx`
          update public.staff_users set name = ${member.name}, role = ${member.role}, is_active = true
          where id = ${id} and restaurant_id = ${rid}
        `;
        if (!(await verifyPin(member.pin, existing.pin_hash))) {
          await tx`update public.staff_users set pin_hash = ${await hashPin(member.pin)} where id = ${id}`;
          await tx`
            update public.staff_sessions set revoked_at = now()
            where restaurant_id = ${rid} and staff_id = ${id} and revoked_at is null
          `;
        }
      }

      // Tables: qr_token is generated once and never overwritten.
      const tableIds = new Map<number, { id: string; qr_token: string }>();
      for (const table of TABLES) {
        const [row] = await tx<{ id: string; qr_token: string }[]>`
          insert into public.tables (restaurant_id, number, label, zone, capacity, qr_token, is_active)
          values (${rid}, ${table.number}, ${`Asztal ${table.number}`}, ${table.zone}, ${table.capacity},
                  ${newQrToken()}, true)
          on conflict (restaurant_id, number) do update
            set label = excluded.label, zone = excluded.zone, capacity = excluded.capacity, is_active = true
          returning id, qr_token
        `;
        tableIds.set(table.number, row);
      }

      // Menu.
      for (const [categoryIndex, category] of MENU.entries()) {
        const categoryId = seedId(rid, `category:${category.key}`);
        await tx`
          insert into public.categories (id, restaurant_id, name_hu, name_en, station, default_course, sort_order, is_active)
          values (${categoryId}, ${rid}, ${category.hu}, ${category.en}, ${category.station}, ${category.course},
                  ${(categoryIndex + 1) * 10}, true)
          on conflict (id) do update
            set name_hu = excluded.name_hu, name_en = excluded.name_en, station = excluded.station,
                default_course = excluded.default_course, sort_order = excluded.sort_order, is_active = true
        `;

        for (const [itemIndex, item] of category.items.entries()) {
          const itemId = seedId(rid, `item:${item.key}`);
          itemCount++;
          await tx`
            insert into public.menu_items (id, restaurant_id, category_id, name_hu, name_en, description_hu,
                                           description_en, price_huf, vat_rate, allergens, is_available,
                                           image_url, sort_order, is_active)
            values (${itemId}, ${rid}, ${categoryId}, ${item.hu}, ${item.en}, ${item.descHu}, ${item.descEn},
                    ${item.price}, ${item.vat}, ${item.allergens}, true, null, ${(itemIndex + 1) * 10}, true)
            on conflict (id) do update
              set category_id = excluded.category_id, name_hu = excluded.name_hu, name_en = excluded.name_en,
                  description_hu = excluded.description_hu, description_en = excluded.description_en,
                  price_huf = excluded.price_huf, vat_rate = excluded.vat_rate, allergens = excluded.allergens,
                  is_available = true, image_url = null, sort_order = excluded.sort_order, is_active = true
          `;

          for (const [groupIndex, group] of (item.groups ?? []).entries()) {
            const groupId = seedId(rid, `group:${item.key}:${group.key}`);
            groupCount++;
            await tx`
              insert into public.modifier_groups (id, restaurant_id, menu_item_id, name_hu, name_en,
                                                  min_select, max_select, sort_order)
              values (${groupId}, ${rid}, ${itemId}, ${group.hu}, ${group.en}, ${group.min}, ${group.max},
                      ${(groupIndex + 1) * 10})
              on conflict (id) do update
                set menu_item_id = excluded.menu_item_id, name_hu = excluded.name_hu, name_en = excluded.name_en,
                    min_select = excluded.min_select, max_select = excluded.max_select,
                    sort_order = excluded.sort_order
            `;

            for (const [optionIndex, option] of group.options.entries()) {
              const optionId = seedId(rid, `option:${item.key}:${group.key}:${option.key}`);
              await tx`
                insert into public.modifier_options (id, restaurant_id, group_id, label_hu, label_en,
                                                     price_delta_huf, allergens, sort_order, is_available)
                values (${optionId}, ${rid}, ${groupId}, ${option.hu}, ${option.en}, ${option.delta ?? 0},
                        ${option.allergens ?? []}, ${(optionIndex + 1) * 10}, true)
                on conflict (id) do update
                  set group_id = excluded.group_id, label_hu = excluded.label_hu, label_en = excluded.label_en,
                      price_delta_huf = excluded.price_delta_huf, allergens = excluded.allergens,
                      sort_order = excluded.sort_order, is_available = true
              `;
            }
          }
        }
      }

      // Table 1: one live, QR-enabled session (the demo board is "handed out").
      const table1 = tableIds.get(1)!;
      const [live] = await tx<{ id: string }[]>`
        select id from public.table_sessions
        where restaurant_id = ${rid} and table_id = ${table1.id} and status in ('open', 'paying')
        for update
      `;
      if (live) {
        await tx`
          update public.table_sessions set session_pin = ${DEMO_SESSION_PIN}, qr_ordering_enabled = true
          where id = ${live.id}
        `;
      } else {
        await tx`
          insert into public.table_sessions (restaurant_id, table_id, status, session_pin, qr_ordering_enabled,
                                             opened_by_staff_id)
          values (${rid}, ${table1.id}, 'open', ${DEMO_SESSION_PIN}, true, ${staffIds.get("waiter")!})
        `;
      }

      return { restaurantId: rid, table1Token: table1.qr_token };
    });

    const baseUrl = env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");
    console.log(`Seeded demo restaurant "${RESTAURANT.name}" (${RESTAURANT.slug}, id ${restaurantId}).`);
    console.log(`  staff: ${STAFF.length}, tables: ${TABLES.length}, categories: ${MENU.length}, items: ${itemCount}, modifier groups: ${groupCount}`);
    console.log(`  staff login:    ${baseUrl}/r/${RESTAURANT.slug}/staff/login`);
    console.log(`  demo PINs:      ${STAFF.map((member) => `${member.name} ${member.pin}`).join(", ")}`);
    console.log(`  Table 1 (open, QR ordering on, session PIN ${DEMO_SESSION_PIN}):`);
    console.log(`  ${baseUrl}/r/${RESTAURANT.slug}/t/${table1Token}`);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().catch((error: unknown) => {
  console.error("db:seed failed:", error instanceof Error ? error.message : error);
  process.exit(1);
});
