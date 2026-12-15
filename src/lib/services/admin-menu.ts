import "server-only";

import type { AdminCategory, AdminGroup, AdminMenuItem, AdminOption, AdminResult, AdminSaveResult } from "@/lib/admin/types";
import { isAllergenCode, type AllergenCode } from "@/lib/i18n/allergens";
import { emitSync } from "@/lib/realtime/emit";
import { kdsTopic, menuTopic } from "@/lib/realtime/topics";
import { getAdminClient } from "@/lib/supabase/admin";
import type {
  CategoryInput,
  MenuItemInput,
  ModifierGroupInput,
  ModifierOptionInput,
} from "@/lib/validation/admin";

/**
 * Admin menu management (Étlap). `restaurantId` always comes from the verified
 * admin session; every query is scoped by it, so ids of another tenant resolve
 * to `not_found`. Categories and items are soft-deleted (`is_active = false`);
 * modifier groups/options are hard-deleted (nothing references them by FK —
 * order items keep jsonb snapshots; DECISIONS.md Phase 5). Every change pings
 * the menu topic, plus both KDS topics (station menus, availability).
 */

const MAX_ROWS = 2000;

interface CategoryRow {
  id: string;
  name_hu: string;
  name_en: string | null;
  station: "kitchen" | "bar";
  default_course: "drink" | "starter" | "main" | "dessert";
  sort_order: number;
  is_active: boolean;
}

interface ItemRow {
  id: string;
  category_id: string;
  name_hu: string;
  name_en: string | null;
  description_hu: string | null;
  description_en: string | null;
  price_huf: number;
  vat_rate: 5 | 27;
  allergens: string[];
  is_available: boolean;
  image_url: string | null;
  sort_order: number;
  is_active: boolean;
}

interface GroupRow {
  id: string;
  menu_item_id: string;
  name_hu: string;
  name_en: string | null;
  min_select: number;
  max_select: number;
  sort_order: number;
}

interface OptionRow {
  id: string;
  group_id: string;
  label_hu: string;
  label_en: string | null;
  price_delta_huf: number;
  allergens: string[];
  is_available: boolean;
  sort_order: number;
}

function allergenList(values: string[]): AllergenCode[] {
  return values.filter(isAllergenCode);
}

function bySort<T extends { sortOrder: number; nameHu?: string; labelHu?: string }>(a: T, b: T): number {
  return a.sortOrder - b.sortOrder || (a.nameHu ?? a.labelHu ?? "").localeCompare(b.nameHu ?? b.labelHu ?? "", "hu");
}

async function pingMenu(restaurantId: string): Promise<void> {
  await emitSync([menuTopic(restaurantId), kdsTopic(restaurantId, "kitchen"), kdsTopic(restaurantId, "bar")]);
}

/** The whole menu tree (inactive rows included) for the admin editor. */
export async function getAdminMenu(restaurantId: string): Promise<AdminCategory[]> {
  const db = getAdminClient();
  const [categories, items, groups, options] = await Promise.all([
    db
      .from("categories")
      .select("id, name_hu, name_en, station, default_course, sort_order, is_active")
      .eq("restaurant_id", restaurantId)
      .limit(MAX_ROWS),
    db
      .from("menu_items")
      .select(
        "id, category_id, name_hu, name_en, description_hu, description_en, price_huf, vat_rate, allergens, is_available, image_url, sort_order, is_active",
      )
      .eq("restaurant_id", restaurantId)
      .limit(MAX_ROWS),
    db
      .from("modifier_groups")
      .select("id, menu_item_id, name_hu, name_en, min_select, max_select, sort_order")
      .eq("restaurant_id", restaurantId)
      .limit(MAX_ROWS),
    db
      .from("modifier_options")
      .select("id, group_id, label_hu, label_en, price_delta_huf, allergens, is_available, sort_order")
      .eq("restaurant_id", restaurantId)
      .limit(MAX_ROWS),
  ]);
  for (const result of [categories, items, groups, options]) {
    if (result.error) throw new Error(`getAdminMenu failed: ${result.error.message}`);
  }

  const optionsByGroup = new Map<string, AdminOption[]>();
  for (const row of (options.data ?? []) as OptionRow[]) {
    const list = optionsByGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      groupId: row.group_id,
      labelHu: row.label_hu,
      labelEn: row.label_en,
      priceDeltaHuf: row.price_delta_huf,
      allergens: allergenList(row.allergens),
      isAvailable: row.is_available,
      sortOrder: row.sort_order,
    });
    optionsByGroup.set(row.group_id, list);
  }

  const groupsByItem = new Map<string, AdminGroup[]>();
  for (const row of (groups.data ?? []) as GroupRow[]) {
    const list = groupsByItem.get(row.menu_item_id) ?? [];
    list.push({
      id: row.id,
      menuItemId: row.menu_item_id,
      nameHu: row.name_hu,
      nameEn: row.name_en,
      minSelect: row.min_select,
      maxSelect: row.max_select,
      sortOrder: row.sort_order,
      options: (optionsByGroup.get(row.id) ?? []).sort(bySort),
    });
    groupsByItem.set(row.menu_item_id, list);
  }

  const itemsByCategory = new Map<string, AdminMenuItem[]>();
  for (const row of (items.data ?? []) as ItemRow[]) {
    const list = itemsByCategory.get(row.category_id) ?? [];
    list.push({
      id: row.id,
      categoryId: row.category_id,
      nameHu: row.name_hu,
      nameEn: row.name_en,
      descriptionHu: row.description_hu,
      descriptionEn: row.description_en,
      priceHuf: row.price_huf,
      vatRate: row.vat_rate,
      allergens: allergenList(row.allergens),
      isAvailable: row.is_available,
      imageUrl: row.image_url,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      groups: (groupsByItem.get(row.id) ?? []).sort(bySort),
    });
    itemsByCategory.set(row.category_id, list);
  }

  return ((categories.data ?? []) as CategoryRow[])
    .map((row) => ({
      id: row.id,
      nameHu: row.name_hu,
      nameEn: row.name_en,
      station: row.station,
      defaultCourse: row.default_course,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      items: (itemsByCategory.get(row.id) ?? []).sort(bySort),
    }))
    .sort(bySort);
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function exists(table: string, restaurantId: string, rowId: string): Promise<boolean> {
  const { data, error } = await getAdminClient()
    .from(table)
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("id", rowId)
    .maybeSingle();
  if (error) throw new Error(`${table} lookup failed: ${error.message}`);
  return data !== null;
}

/** Insert (no id) or tenant-scoped update (id) of one row; returns its id. */
async function upsertRow(
  table: string,
  restaurantId: string,
  rowId: string | undefined,
  values: Record<string, unknown>,
): Promise<AdminSaveResult> {
  const db = getAdminClient();
  if (rowId === undefined) {
    const { data, error } = await db
      .from(table)
      .insert({ ...values, restaurant_id: restaurantId })
      .select("id")
      .single();
    if (error) throw new Error(`${table} insert failed: ${error.message}`);
    return { ok: true, id: (data as { id: string }).id };
  }
  const { data, error } = await db
    .from(table)
    .update(values)
    .eq("restaurant_id", restaurantId)
    .eq("id", rowId)
    .select("id");
  if (error) throw new Error(`${table} update failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  return { ok: true, id: rowId };
}

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

export async function saveCategory(restaurantId: string, input: CategoryInput): Promise<AdminSaveResult> {
  const result = await upsertRow("categories", restaurantId, input.id, {
    name_hu: input.nameHu,
    name_en: input.nameEn,
    station: input.station,
    default_course: input.defaultCourse,
    sort_order: input.sortOrder,
    is_active: input.isActive,
  });
  if (result.ok) await pingMenu(restaurantId);
  return result;
}

/** Soft delete: the category and its items disappear from the guest menu. */
export async function deactivateCategory(restaurantId: string, categoryId: string): Promise<AdminResult> {
  const { data, error } = await getAdminClient()
    .from("categories")
    .update({ is_active: false })
    .eq("restaurant_id", restaurantId)
    .eq("id", categoryId)
    .select("id");
  if (error) throw new Error(`deactivateCategory failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await pingMenu(restaurantId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Items
// ---------------------------------------------------------------------------

/**
 * "Final unit price > 0" (CLAUDE.md §4): every option of the item must keep
 * `price + delta > 0` on its own. create_order_tx re-checks the combined price.
 */
async function lowestOptionDelta(restaurantId: string, menuItemId: string): Promise<number | null> {
  const db = getAdminClient();
  const { data: groups, error } = await db
    .from("modifier_groups")
    .select("id")
    .eq("restaurant_id", restaurantId)
    .eq("menu_item_id", menuItemId);
  if (error) throw new Error(`lowestOptionDelta failed: ${error.message}`);
  const groupIds = ((groups ?? []) as { id: string }[]).map((group) => group.id);
  if (groupIds.length === 0) return null;
  const { data: options, error: optionError } = await db
    .from("modifier_options")
    .select("price_delta_huf")
    .eq("restaurant_id", restaurantId)
    .in("group_id", groupIds)
    .order("price_delta_huf", { ascending: true })
    .limit(1);
  if (optionError) throw new Error(`lowestOptionDelta failed: ${optionError.message}`);
  const lowest = (options ?? [])[0] as { price_delta_huf: number } | undefined;
  return lowest ? lowest.price_delta_huf : null;
}

export async function saveMenuItem(restaurantId: string, input: MenuItemInput): Promise<AdminSaveResult> {
  if (!(await exists("categories", restaurantId, input.categoryId))) return { ok: false, code: "not_found" };
  if (input.id !== undefined) {
    const lowest = await lowestOptionDelta(restaurantId, input.id);
    if (lowest !== null && input.priceHuf + lowest <= 0) return { ok: false, code: "price_invalid" };
  }
  const result = await upsertRow("menu_items", restaurantId, input.id, {
    category_id: input.categoryId,
    name_hu: input.nameHu,
    name_en: input.nameEn,
    description_hu: input.descriptionHu,
    description_en: input.descriptionEn,
    price_huf: input.priceHuf,
    vat_rate: input.vatRate,
    allergens: input.allergens,
    is_available: input.isAvailable,
    image_url: input.imageUrl,
    sort_order: input.sortOrder,
    is_active: input.isActive,
  });
  if (result.ok) await pingMenu(restaurantId);
  return result;
}

export async function deactivateMenuItem(restaurantId: string, itemId: string): Promise<AdminResult> {
  const { data, error } = await getAdminClient()
    .from("menu_items")
    .update({ is_active: false })
    .eq("restaurant_id", restaurantId)
    .eq("id", itemId)
    .select("id");
  if (error) throw new Error(`deactivateMenuItem failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await pingMenu(restaurantId);
  return { ok: true };
}

// ---------------------------------------------------------------------------
// Modifier groups / options
// ---------------------------------------------------------------------------

export async function saveModifierGroup(restaurantId: string, input: ModifierGroupInput): Promise<AdminSaveResult> {
  if (input.minSelect > input.maxSelect) return { ok: false, code: "select_range" };
  if (!(await exists("menu_items", restaurantId, input.menuItemId))) return { ok: false, code: "not_found" };
  const result = await upsertRow("modifier_groups", restaurantId, input.id, {
    menu_item_id: input.menuItemId,
    name_hu: input.nameHu,
    name_en: input.nameEn,
    min_select: input.minSelect,
    max_select: input.maxSelect,
    sort_order: input.sortOrder,
  });
  if (result.ok) await pingMenu(restaurantId);
  return result;
}

/** Hard delete: options first, then the group (both tenant-scoped). */
export async function deleteModifierGroup(restaurantId: string, groupId: string): Promise<AdminResult> {
  if (!(await exists("modifier_groups", restaurantId, groupId))) return { ok: false, code: "not_found" };
  const db = getAdminClient();
  const { error: optionError } = await db
    .from("modifier_options")
    .delete()
    .eq("restaurant_id", restaurantId)
    .eq("group_id", groupId);
  if (optionError) throw new Error(`deleteModifierGroup failed: ${optionError.message}`);
  const { error } = await db.from("modifier_groups").delete().eq("restaurant_id", restaurantId).eq("id", groupId);
  if (error) throw new Error(`deleteModifierGroup failed: ${error.message}`);
  await pingMenu(restaurantId);
  return { ok: true };
}

export async function saveModifierOption(restaurantId: string, input: ModifierOptionInput): Promise<AdminSaveResult> {
  const db = getAdminClient();
  const { data: group, error } = await db
    .from("modifier_groups")
    .select("menu_item_id")
    .eq("restaurant_id", restaurantId)
    .eq("id", input.groupId)
    .maybeSingle();
  if (error) throw new Error(`saveModifierOption failed: ${error.message}`);
  if (!group) return { ok: false, code: "not_found" };
  const { data: item, error: itemError } = await db
    .from("menu_items")
    .select("price_huf")
    .eq("restaurant_id", restaurantId)
    .eq("id", (group as { menu_item_id: string }).menu_item_id)
    .single();
  if (itemError) throw new Error(`saveModifierOption failed: ${itemError.message}`);
  if ((item as { price_huf: number }).price_huf + input.priceDeltaHuf <= 0) return { ok: false, code: "price_invalid" };

  const result = await upsertRow("modifier_options", restaurantId, input.id, {
    group_id: input.groupId,
    label_hu: input.labelHu,
    label_en: input.labelEn,
    price_delta_huf: input.priceDeltaHuf,
    allergens: input.allergens,
    is_available: input.isAvailable,
    sort_order: input.sortOrder,
  });
  if (result.ok) await pingMenu(restaurantId);
  return result;
}

export async function deleteModifierOption(restaurantId: string, optionId: string): Promise<AdminResult> {
  const { data, error } = await getAdminClient()
    .from("modifier_options")
    .delete()
    .eq("restaurant_id", restaurantId)
    .eq("id", optionId)
    .select("id");
  if (error) throw new Error(`deleteModifierOption failed: ${error.message}`);
  if (!data || data.length === 0) return { ok: false, code: "not_found" };
  await pingMenu(restaurantId);
  return { ok: true };
}
