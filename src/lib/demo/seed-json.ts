/**
 * Builds the jsonb seed that `demo_restore_seed` (migration 0009) applies:
 * settings, staff, tables and menu with deterministic ids. Pure; the caller
 * supplies PIN hashes and fresh QR tokens (CSPRNG), so no secret or random
 * value is ever produced in SQL.
 */
import { seedId, type CategorySeed } from "./korzo-seed";

export interface SeedRestaurant {
  name: string;
  orderingMode: "pin_required" | "waiter_approval";
  serviceFeePct: number;
}

export interface SeedStaff {
  key: string;
  name: string;
  role: "admin" | "waiter" | "kitchen" | "bar";
  pinHash: string;
}

export interface SeedTable {
  number: number;
  label: string;
  zone: string | null;
  capacity: number;
  /** Used only when the table does not exist yet; existing boards keep their token. */
  qrToken: string;
}

export interface DemoSeedJson {
  restaurant: {
    name: string;
    ordering_mode: string;
    service_fee_pct: number;
    business_day_cutoff_hour: number;
    timezone: string;
    kds_warn_minutes: number;
    kds_late_minutes: number;
  };
  staff: { id: string; name: string; role: string; pin_hash: string }[];
  tables: { number: number; label: string; zone: string | null; capacity: number; qr_token: string }[];
  categories: { id: string; name_hu: string; name_en: string; station: string; default_course: string; sort_order: number }[];
  items: {
    id: string;
    category_id: string;
    name_hu: string;
    name_en: string;
    description_hu: string;
    description_en: string;
    price_huf: number;
    vat_rate: number;
    allergens: string[];
    sort_order: number;
  }[];
  groups: { id: string; menu_item_id: string; name_hu: string; name_en: string; min_select: number; max_select: number; sort_order: number }[];
  options: {
    id: string;
    group_id: string;
    label_hu: string;
    label_en: string;
    price_delta_huf: number;
    allergens: string[];
    sort_order: number;
  }[];
  session: { table_number: number; session_pin: string; opened_by_staff_id: string | null };
}

export function buildSeedJson(
  restaurantId: string,
  input: {
    restaurant: SeedRestaurant;
    staff: SeedStaff[];
    tables: SeedTable[];
    menu: CategorySeed[];
    sessionPin: string;
    openedByStaffKey: string | null;
  },
): DemoSeedJson {
  const seed: DemoSeedJson = {
    restaurant: {
      name: input.restaurant.name,
      ordering_mode: input.restaurant.orderingMode,
      service_fee_pct: input.restaurant.serviceFeePct,
      business_day_cutoff_hour: 4,
      timezone: "Europe/Budapest",
      kds_warn_minutes: 15,
      kds_late_minutes: 25,
    },
    staff: input.staff.map((member) => ({
      id: seedId(restaurantId, `staff:${member.key}`),
      name: member.name,
      role: member.role,
      pin_hash: member.pinHash,
    })),
    tables: input.tables.map((table) => ({
      number: table.number,
      label: table.label,
      zone: table.zone,
      capacity: table.capacity,
      qr_token: table.qrToken,
    })),
    categories: [],
    items: [],
    groups: [],
    options: [],
    session: {
      table_number: 1,
      session_pin: input.sessionPin,
      opened_by_staff_id: input.openedByStaffKey ? seedId(restaurantId, `staff:${input.openedByStaffKey}`) : null,
    },
  };

  for (const [categoryIndex, category] of input.menu.entries()) {
    const categoryId = seedId(restaurantId, `category:${category.key}`);
    seed.categories.push({
      id: categoryId,
      name_hu: category.hu,
      name_en: category.en,
      station: category.station,
      default_course: category.course,
      sort_order: (categoryIndex + 1) * 10,
    });
    for (const [itemIndex, item] of category.items.entries()) {
      const itemId = seedId(restaurantId, `item:${item.key}`);
      seed.items.push({
        id: itemId,
        category_id: categoryId,
        name_hu: item.hu,
        name_en: item.en,
        description_hu: item.descHu,
        description_en: item.descEn,
        price_huf: item.price,
        vat_rate: item.vat,
        allergens: [...item.allergens],
        sort_order: (itemIndex + 1) * 10,
      });
      for (const [groupIndex, group] of (item.groups ?? []).entries()) {
        const groupId = seedId(restaurantId, `group:${item.key}:${group.key}`);
        seed.groups.push({
          id: groupId,
          menu_item_id: itemId,
          name_hu: group.hu,
          name_en: group.en,
          min_select: group.min,
          max_select: group.max,
          sort_order: (groupIndex + 1) * 10,
        });
        for (const [optionIndex, option] of group.options.entries()) {
          seed.options.push({
            id: seedId(restaurantId, `option:${item.key}:${group.key}:${option.key}`),
            group_id: groupId,
            label_hu: option.hu,
            label_en: option.en,
            price_delta_huf: option.delta ?? 0,
            allergens: [...(option.allergens ?? [])],
            sort_order: (optionIndex + 1) * 10,
          });
        }
      }
    }
  }
  return seed;
}
