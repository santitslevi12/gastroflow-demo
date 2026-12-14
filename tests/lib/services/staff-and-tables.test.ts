/**
 * PIN rules for real tenants (CLAUDE.md §3.4: uniqueness among active staff,
 * trivial PINs rejected) and guest QR resolution (§3.5: token must belong to
 * an active table of the restaurant in the URL; anything else → 404).
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { verifyPin } from "@/lib/auth/pin";
import { changeStaffPin, checkPinAvailable } from "@/lib/services/staff";
import { findGuestTable } from "@/lib/services/tables";
import { connectDb, randomQrToken } from "../../helpers/supabase";
import { createTestTenant, deleteTestTenants, type TestTenant } from "../../helpers/tenant";

const sql = connectDb();
let a: TestTenant;
let b: TestTenant;

beforeAll(async () => {
  a = await createTestTenant(sql, {
    staff: {
      anna: ["waiter", "5823"],
      bela: ["kitchen", "7391"],
      former: ["bar", "2604"],
    },
    tables: 2,
  });
  await sql`update public.staff_users set is_active = false where id = ${a.staff.former.id}`;
  b = await createTestTenant(sql, { staff: { cili: ["waiter", "8152"] }, tables: 1 });
});

afterAll(async () => {
  await deleteTestTenants(sql, [a, b].filter(Boolean));
  await sql.end({ timeout: 5 });
});

describe("checkPinAvailable", () => {
  it("rejects a PIN already used by another active staff user of the restaurant", async () => {
    expect(await checkPinAvailable(a.restaurantId, "7391")).toEqual({ ok: false, code: "GF_PIN_TAKEN" });
    expect(await checkPinAvailable(a.restaurantId, "7391", { excludeStaffId: a.staff.anna.id })).toEqual({
      ok: false,
      code: "GF_PIN_TAKEN",
    });
  });

  it("allows the user's own current PIN, inactive users' PINs and other tenants' PINs", async () => {
    expect(await checkPinAvailable(a.restaurantId, "5823", { excludeStaffId: a.staff.anna.id })).toEqual({ ok: true });
    expect(await checkPinAvailable(a.restaurantId, "2604")).toEqual({ ok: true });
    expect(await checkPinAvailable(a.restaurantId, "8152")).toEqual({ ok: true });
  });

  it.each(["0000", "1111", "1234", "4321", "0123"])("rejects trivial PIN %s", async (pin) => {
    expect(await checkPinAvailable(a.restaurantId, pin)).toEqual({ ok: false, code: "GF_PIN_TRIVIAL" });
  });

  it.each(["", "123", "12345", "12a4"])("rejects malformed PIN %j", async (pin) => {
    expect(await checkPinAvailable(a.restaurantId, pin)).toEqual({ ok: false, code: "GF_PIN_FORMAT" });
  });
});

describe("changeStaffPin", () => {
  async function storedHash(staffId: string): Promise<string> {
    const [row] = await sql<{ pin_hash: string }[]>`select pin_hash from public.staff_users where id = ${staffId}`;
    return row.pin_hash;
  }

  it("refuses a PIN taken by a colleague and leaves the hash unchanged", async () => {
    const before = await storedHash(a.staff.anna.id);
    expect(await changeStaffPin(a.restaurantId, a.staff.anna.id, "7391")).toEqual({ ok: false, code: "GF_PIN_TAKEN" });
    expect(await storedHash(a.staff.anna.id)).toBe(before);
  });

  it("refuses to touch another restaurant's staff", async () => {
    const before = await storedHash(b.staff.cili.id);
    expect(await changeStaffPin(a.restaurantId, b.staff.cili.id, "3962")).toEqual({ ok: false, code: "GF_NOT_FOUND" });
    expect(await storedHash(b.staff.cili.id)).toBe(before);
  });

  it("stores a new hash for a valid, free PIN", async () => {
    expect(await changeStaffPin(a.restaurantId, a.staff.anna.id, "3962")).toEqual({ ok: true });
    const hash = await storedHash(a.staff.anna.id);
    expect(await verifyPin("3962", hash)).toBe(true);
    expect(await verifyPin("5823", hash)).toBe(false);
  });
});

describe("findGuestTable", () => {
  it("resolves a QR token of the restaurant in the URL", async () => {
    const table = a.tables[0];
    const guest = await findGuestTable(a.slug, table.qrToken);
    expect(guest?.restaurant.id).toBe(a.restaurantId);
    expect(guest?.table).toEqual({ id: table.id, number: 1, label: "Asztal 1" });
  });

  it("returns null for another restaurant's token, unknown or malformed tokens", async () => {
    expect(await findGuestTable(a.slug, b.tables[0].qrToken)).toBeNull();
    expect(await findGuestTable(a.slug, randomQrToken())).toBeNull();
    expect(await findGuestTable(a.slug, "1")).toBeNull();
    expect(await findGuestTable(a.slug, "short")).toBeNull();
    expect(await findGuestTable("gf-test-nope-nope", a.tables[0].qrToken)).toBeNull();
  });

  it("returns null for an inactive table", async () => {
    const table = a.tables[1];
    await sql`update public.tables set is_active = false where id = ${table.id}`;
    expect(await findGuestTable(a.slug, table.qrToken)).toBeNull();
  });

  it("treats an expired sandbox restaurant as not found", async () => {
    const sandbox = await createTestTenant(sql, { tables: 1, isDemo: true });
    try {
      await sql`update public.restaurants set expires_at = now() - interval '1 minute' where id = ${sandbox.restaurantId}`;
      expect(await findGuestTable(sandbox.slug, sandbox.tables[0].qrToken)).toBeNull();
      await sql`update public.restaurants set expires_at = now() + interval '1 hour' where id = ${sandbox.restaurantId}`;
      expect(await findGuestTable(sandbox.slug, sandbox.tables[0].qrToken)).not.toBeNull();
    } finally {
      await deleteTestTenants(sql, [sandbox]);
    }
  });
});
