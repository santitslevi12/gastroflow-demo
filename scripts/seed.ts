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
import { randomBytes } from "node:crypto";
import { hashPin, verifyPin } from "../src/lib/auth/pin";
import { DEMO_SESSION_PIN, MENU, RESTAURANT, STAFF, TABLES, seedId } from "../src/lib/demo/korzo-seed";
import { connectDb, loadLocalEnv } from "./lib/db";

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
