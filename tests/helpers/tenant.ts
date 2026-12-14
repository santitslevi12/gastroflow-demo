import { hashPin } from "@/lib/auth/pin";
import type { StaffRole } from "@/lib/auth/roles";
import type { Db } from "../../scripts/lib/db";
import { randomQrToken, randomSuffix } from "./supabase";

type Sql = Db;

export interface TestTenant {
  restaurantId: string;
  slug: string;
  staff: Record<string, { id: string; role: StaffRole; pin: string }>;
  tables: { id: string; number: number; qrToken: string }[];
}

/**
 * Throwaway tenant for integration tests (CLAUDE.md §10). Staff are given as
 * `{ key: [role, pin] }`; PINs are hashed with the real hashPin.
 */
export async function createTestTenant(
  sql: Sql,
  options: { staff?: Record<string, [StaffRole, string]>; tables?: number; isDemo?: boolean } = {},
): Promise<TestTenant> {
  const slug = `gf-test-${randomSuffix()}`;
  const [restaurant] = await sql<{ id: string }[]>`
    insert into public.restaurants (slug, name, is_demo)
    values (${slug}, 'Teszt Bisztró', ${options.isDemo ?? false}) returning id
  `;
  const restaurantId = restaurant.id;

  const staff: TestTenant["staff"] = {};
  for (const [key, [role, pin]] of Object.entries(options.staff ?? {})) {
    const [row] = await sql<{ id: string }[]>`
      insert into public.staff_users (restaurant_id, name, role, pin_hash)
      values (${restaurantId}, ${`Teszt ${key}`}, ${role}, ${await hashPin(pin)}) returning id
    `;
    staff[key] = { id: row.id, role, pin };
  }

  const tables: TestTenant["tables"] = [];
  for (let number = 1; number <= (options.tables ?? 0); number++) {
    const qrToken = randomQrToken();
    const [row] = await sql<{ id: string }[]>`
      insert into public.tables (restaurant_id, number, label, qr_token)
      values (${restaurantId}, ${number}, ${`Asztal ${number}`}, ${qrToken}) returning id
    `;
    tables.push({ id: row.id, number, qrToken });
  }

  return { restaurantId, slug, staff, tables };
}

/** Deletes tenants (cascades to all their rows) and their login rate-limit buckets. */
export async function deleteTestTenants(sql: Sql, tenants: TestTenant[]): Promise<void> {
  if (tenants.length === 0) return;
  await sql`delete from public.restaurants where id in ${sql(tenants.map((tenant) => tenant.restaurantId))}`;
  for (const tenant of tenants) {
    await sql`delete from public.rate_limits where bucket_key like ${`staff-login:%:${tenant.slug}`}`;
  }
}
