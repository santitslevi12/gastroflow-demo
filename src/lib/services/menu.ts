import "server-only";

import type {
  Course,
  GuestCategory,
  GuestMenu,
  GuestMenuItem,
  GuestModifierGroup,
  MenuAvailability,
} from "@/lib/guest/types";
import { isAllergenCode, type AllergenCode } from "@/lib/i18n/allergens";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Guest menu reads (CLAUDE.md §3.1). `restaurantId` always comes from the
 * resolved QR token, never from client input. Inactive categories/items are
 * omitted; unavailable ones are returned flagged ("Elfogyott", §5.7).
 */

interface CategoryRow {
  id: string;
  name_hu: string;
  name_en: string | null;
  default_course: Course;
}

interface ItemRow {
  id: string;
  category_id: string;
  name_hu: string;
  name_en: string | null;
  description_hu: string | null;
  description_en: string | null;
  price_huf: number;
  allergens: string[];
  is_available: boolean;
  image_url: string | null;
}

interface GroupRow {
  id: string;
  menu_item_id: string;
  name_hu: string;
  name_en: string | null;
  min_select: number;
  max_select: number;
}

interface OptionRow {
  id: string;
  group_id: string;
  label_hu: string;
  label_en: string | null;
  price_delta_huf: number;
  allergens: string[];
  is_available: boolean;
}

function allergenList(values: string[]): AllergenCode[] {
  return values.filter(isAllergenCode);
}

export async function getGuestMenu(restaurantId: string): Promise<GuestMenu> {
  const db = getAdminClient();
  const [categories, items, groups, options] = await Promise.all([
    db
      .from("categories")
      .select("id, name_hu, name_en, default_course")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .order("sort_order")
      .order("id"),
    db
      .from("menu_items")
      .select("id, category_id, name_hu, name_en, description_hu, description_en, price_huf, allergens, is_available, image_url")
      .eq("restaurant_id", restaurantId)
      .eq("is_active", true)
      .order("sort_order")
      .order("id"),
    db
      .from("modifier_groups")
      .select("id, menu_item_id, name_hu, name_en, min_select, max_select")
      .eq("restaurant_id", restaurantId)
      .order("sort_order")
      .order("id"),
    db
      .from("modifier_options")
      .select("id, group_id, label_hu, label_en, price_delta_huf, allergens, is_available")
      .eq("restaurant_id", restaurantId)
      .order("sort_order")
      .order("id"),
  ]);
  for (const result of [categories, items, groups, options]) {
    if (result.error) throw new Error(`getGuestMenu failed: ${result.error.message}`);
  }

  const optionsByGroup = new Map<string, OptionRow[]>();
  for (const option of (options.data ?? []) as OptionRow[]) {
    const list = optionsByGroup.get(option.group_id) ?? [];
    list.push(option);
    optionsByGroup.set(option.group_id, list);
  }

  const groupsByItem = new Map<string, GuestModifierGroup[]>();
  for (const group of (groups.data ?? []) as GroupRow[]) {
    const list = groupsByItem.get(group.menu_item_id) ?? [];
    list.push({
      id: group.id,
      nameHu: group.name_hu,
      nameEn: group.name_en,
      minSelect: group.min_select,
      maxSelect: group.max_select,
      options: (optionsByGroup.get(group.id) ?? []).map((option) => ({
        id: option.id,
        labelHu: option.label_hu,
        labelEn: option.label_en,
        priceDeltaHuf: option.price_delta_huf,
        allergens: allergenList(option.allergens),
        isAvailable: option.is_available,
      })),
    });
    groupsByItem.set(group.menu_item_id, list);
  }

  const categoryRows = (categories.data ?? []) as CategoryRow[];
  const courseByCategory = new Map(categoryRows.map((category) => [category.id, category.default_course]));
  const itemsByCategory = new Map<string, GuestMenuItem[]>();
  for (const item of (items.data ?? []) as ItemRow[]) {
    const course = courseByCategory.get(item.category_id);
    if (!course) continue; // inactive category
    const list = itemsByCategory.get(item.category_id) ?? [];
    list.push({
      id: item.id,
      nameHu: item.name_hu,
      nameEn: item.name_en,
      descriptionHu: item.description_hu,
      descriptionEn: item.description_en,
      priceHuf: item.price_huf,
      allergens: allergenList(item.allergens),
      isAvailable: item.is_available,
      imageUrl: item.image_url,
      course,
      groups: groupsByItem.get(item.id) ?? [],
    });
    itemsByCategory.set(item.category_id, list);
  }

  const result: GuestCategory[] = categoryRows
    .map((category) => ({
      id: category.id,
      nameHu: category.name_hu,
      nameEn: category.name_en,
      course: category.default_course,
      items: itemsByCategory.get(category.id) ?? [],
    }))
    .filter((category) => category.items.length > 0);
  return { categories: result };
}

/** Cheap availability read for live refetch ("Elfogyott" via the menu topic). */
export async function getMenuAvailability(restaurantId: string): Promise<MenuAvailability> {
  const db = getAdminClient();
  const [items, options] = await Promise.all([
    db.from("menu_items").select("id").eq("restaurant_id", restaurantId).eq("is_available", false),
    db.from("modifier_options").select("id").eq("restaurant_id", restaurantId).eq("is_available", false),
  ]);
  if (items.error) throw new Error(`getMenuAvailability items failed: ${items.error.message}`);
  if (options.error) throw new Error(`getMenuAvailability options failed: ${options.error.message}`);
  return {
    unavailableItemIds: ((items.data ?? []) as { id: string }[]).map((row) => row.id),
    unavailableOptionIds: ((options.data ?? []) as { id: string }[]).map((row) => row.id),
  };
}
