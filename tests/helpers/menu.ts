import { createHash, randomBytes } from "node:crypto";
import type { Db } from "../../scripts/lib/db";

type Sql = Db;

/**
 * Throwaway menu + session helpers for ordering tests. Covers every coursing
 * class, required/optional/multi modifier groups, a negative price delta, and
 * unavailable / inactive rows.
 */
export interface TestMenu {
  categories: { starters: string; mains: string; desserts: string; drinks: string };
  items: {
    soup: string; // starter, 2000, [gluten, celery]
    steak: string; // main, 5000, no groups
    pork: string; // main, 4000, side (1..1) + sauce (0..2)
    cake: string; // dessert, 1500
    lemonade: string; // drink (bar), 1000
    beer: string; // drink (bar), 1500, 27% VAT, size (1..1) with -600 option
    soldOut: string; // main, is_available = false
    retired: string; // main, is_active = false
  };
  options: {
    fries: string; // side, 0
    salad: string; // side, +300, [mustard]
    rice: string; // side, unavailable
    tartar: string; // sauce, +450, [eggs]
    pepper: string; // sauce, +500, [milk]
    large: string; // beer 0.5 l, 0
    small: string; // beer 0.3 l, -600
  };
}

async function insertCategory(
  sql: Sql,
  restaurantId: string,
  name: string,
  station: "kitchen" | "bar",
  course: string,
  sort: number,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.categories (restaurant_id, name_hu, name_en, station, default_course, sort_order)
    values (${restaurantId}, ${name}, ${`${name} EN`}, ${station}, ${course}, ${sort}) returning id
  `;
  return row.id;
}

async function insertItem(
  sql: Sql,
  restaurantId: string,
  categoryId: string,
  item: { name: string; price: number; vat?: 5 | 27; allergens?: string[]; available?: boolean; active?: boolean },
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.menu_items
      (restaurant_id, category_id, name_hu, name_en, price_huf, vat_rate, allergens, is_available, is_active)
    values (${restaurantId}, ${categoryId}, ${item.name}, ${`${item.name} EN`}, ${item.price}, ${item.vat ?? 5},
            ${item.allergens ?? []}, ${item.available ?? true}, ${item.active ?? true})
    returning id
  `;
  return row.id;
}

async function insertGroup(
  sql: Sql,
  restaurantId: string,
  itemId: string,
  name: string,
  min: number,
  max: number,
  sort: number,
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.modifier_groups (restaurant_id, menu_item_id, name_hu, name_en, min_select, max_select, sort_order)
    values (${restaurantId}, ${itemId}, ${name}, ${`${name} EN`}, ${min}, ${max}, ${sort}) returning id
  `;
  return row.id;
}

async function insertOption(
  sql: Sql,
  restaurantId: string,
  groupId: string,
  option: { label: string; delta?: number; allergens?: string[]; available?: boolean; sort: number },
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.modifier_options
      (restaurant_id, group_id, label_hu, label_en, price_delta_huf, allergens, is_available, sort_order)
    values (${restaurantId}, ${groupId}, ${option.label}, ${`${option.label} EN`}, ${option.delta ?? 0},
            ${option.allergens ?? []}, ${option.available ?? true}, ${option.sort})
    returning id
  `;
  return row.id;
}

export async function createTestMenu(sql: Sql, restaurantId: string): Promise<TestMenu> {
  const starters = await insertCategory(sql, restaurantId, "Előételek", "kitchen", "starter", 1);
  const mains = await insertCategory(sql, restaurantId, "Főételek", "kitchen", "main", 2);
  const desserts = await insertCategory(sql, restaurantId, "Desszertek", "kitchen", "dessert", 3);
  const drinks = await insertCategory(sql, restaurantId, "Italok", "bar", "drink", 4);

  const soup = await insertItem(sql, restaurantId, starters, { name: "Leves", price: 2000, allergens: ["gluten", "celery"] });
  const steak = await insertItem(sql, restaurantId, mains, { name: "Steak", price: 5000 });
  const pork = await insertItem(sql, restaurantId, mains, { name: "Rántott szelet", price: 4000, allergens: ["gluten", "eggs"] });
  const cake = await insertItem(sql, restaurantId, desserts, { name: "Torta", price: 1500, allergens: ["milk", "eggs"] });
  const lemonade = await insertItem(sql, restaurantId, drinks, { name: "Limonádé", price: 1000 });
  const beer = await insertItem(sql, restaurantId, drinks, { name: "Sör", price: 1500, vat: 27, allergens: ["gluten"] });
  const soldOut = await insertItem(sql, restaurantId, mains, { name: "Elfogyott étel", price: 3000, available: false });
  const retired = await insertItem(sql, restaurantId, mains, { name: "Régi étel", price: 3000, active: false });

  const side = await insertGroup(sql, restaurantId, pork, "Köret", 1, 1, 1);
  const sauce = await insertGroup(sql, restaurantId, pork, "Mártás", 0, 2, 2);
  const size = await insertGroup(sql, restaurantId, beer, "Kiszerelés", 1, 1, 1);

  return {
    categories: { starters, mains, desserts, drinks },
    items: { soup, steak, pork, cake, lemonade, beer, soldOut, retired },
    options: {
      fries: await insertOption(sql, restaurantId, side, { label: "Hasábburgonya", sort: 1 }),
      salad: await insertOption(sql, restaurantId, side, { label: "Saláta", delta: 300, allergens: ["mustard"], sort: 2 }),
      rice: await insertOption(sql, restaurantId, side, { label: "Rizs", available: false, sort: 3 }),
      tartar: await insertOption(sql, restaurantId, sauce, { label: "Tartár", delta: 450, allergens: ["eggs"], sort: 1 }),
      pepper: await insertOption(sql, restaurantId, sauce, { label: "Bors", delta: 500, allergens: ["milk"], sort: 2 }),
      large: await insertOption(sql, restaurantId, size, { label: "0,5 l", sort: 1 }),
      small: await insertOption(sql, restaurantId, size, { label: "0,3 l", delta: -600, sort: 2 }),
    },
  };
}

export async function openTestSession(
  sql: Sql,
  restaurantId: string,
  tableId: string,
  options: { qr?: boolean; pin?: string | null; status?: "open" | "paying" } = {},
): Promise<string> {
  const [row] = await sql<{ id: string }[]>`
    insert into public.table_sessions (restaurant_id, table_id, status, session_pin, qr_ordering_enabled)
    values (${restaurantId}, ${tableId}, ${options.status ?? "open"}, ${options.pin === undefined ? "4821" : options.pin},
            ${options.qr ?? true})
    returning id
  `;
  return row.id;
}

export async function closeTestSession(sql: Sql, sessionId: string): Promise<void> {
  await sql`update public.table_sessions set status = 'closed', closed_at = now() where id = ${sessionId}`;
}

/** A guest_sessions row with a random token hash (for direct RPC tests). */
export async function insertGuestSession(
  sql: Sql,
  restaurantId: string,
  tableSessionId: string,
  expiresInSeconds = 3600,
): Promise<string> {
  const hash = createHash("sha256").update(randomBytes(32)).digest("hex");
  const [row] = await sql<{ id: string }[]>`
    insert into public.guest_sessions (restaurant_id, table_session_id, token_hash, expires_at)
    values (${restaurantId}, ${tableSessionId}, ${hash}, now() + make_interval(secs => ${expiresInSeconds}))
    returning id
  `;
  return row.id;
}
