import { describe, expect, it } from "vitest";
import {
  basisPointsToPctText,
  categoryInputSchema,
  menuItemInputSchema,
  modifierGroupInputSchema,
  serviceFeePctSchema,
  settingsInputSchema,
  staffCreateInputSchema,
  tableInputSchema,
} from "@/lib/validation/admin";

const uuid = "8f8c6b2e-3f0a-4d5c-9a6e-1b2c3d4e5f60";

const item = {
  categoryId: uuid,
  nameHu: "Gulyásleves",
  nameEn: "",
  descriptionHu: null,
  descriptionEn: "  ",
  priceHuf: 3290,
  vatRate: 5,
  allergens: ["gluten", "celery", "gluten"],
  isAvailable: true,
  imageUrl: "",
  sortOrder: 10,
  isActive: true,
};

const settings = {
  name: "Korzó Bisztró",
  orderingMode: "waiter_approval",
  serviceFeePct: "10",
  businessDayCutoffHour: 4,
  kdsWarnMinutes: 15,
  kdsLateMinutes: 25,
};

describe("admin validation", () => {
  it("normalizes optional text to null and de-duplicates allergens", () => {
    const parsed = menuItemInputSchema.parse(item);
    expect(parsed.nameEn).toBeNull();
    expect(parsed.descriptionEn).toBeNull();
    expect(parsed.imageUrl).toBeNull();
    expect(parsed.allergens).toEqual(["gluten", "celery"]);
  });

  it("rejects non-https image URLs, bad VAT rates, zero prices and unknown allergens", () => {
    expect(menuItemInputSchema.safeParse({ ...item, imageUrl: "http://example.com/a.jpg" }).success).toBe(false);
    expect(menuItemInputSchema.safeParse({ ...item, imageUrl: "javascript:alert(1)" }).success).toBe(false);
    expect(menuItemInputSchema.safeParse({ ...item, imageUrl: "https://example.com/a.jpg" }).success).toBe(true);
    expect(menuItemInputSchema.safeParse({ ...item, vatRate: 18 }).success).toBe(false);
    expect(menuItemInputSchema.safeParse({ ...item, priceHuf: 0 }).success).toBe(false);
    expect(menuItemInputSchema.safeParse({ ...item, priceHuf: 12.5 }).success).toBe(false);
    expect(menuItemInputSchema.safeParse({ ...item, allergens: ["shellfish"] }).success).toBe(false);
  });

  it("every schema is strict: unknown keys such as restaurantId are rejected", () => {
    expect(menuItemInputSchema.safeParse({ ...item, restaurantId: uuid }).success).toBe(false);
    expect(
      categoryInputSchema.safeParse({
        nameHu: "Levesek",
        nameEn: null,
        station: "kitchen",
        defaultCourse: "starter",
        sortOrder: 10,
        isActive: true,
        restaurant_id: uuid,
      }).success,
    ).toBe(false);
    expect(tableInputSchema.safeParse({ number: 1, label: null, zone: null, capacity: 4, isActive: true, qrToken: "x" }).success).toBe(false);
    expect(staffCreateInputSchema.safeParse({ name: "Anna", role: "waiter", pin: "5823", pinHash: "scrypt$" }).success).toBe(false);
    expect(modifierGroupInputSchema.safeParse({ menuItemId: uuid, nameHu: "Köret", nameEn: null, minSelect: 0, maxSelect: 1, sortOrder: 0, restaurantId: uuid }).success).toBe(false);
  });

  it("settings never accept is_demo / expires_at / slug", () => {
    expect(settingsInputSchema.safeParse(settings).success).toBe(true);
    for (const extra of [{ isDemo: false }, { is_demo: false }, { expiresAt: null }, { expires_at: null }, { slug: "x" }]) {
      expect(settingsInputSchema.safeParse({ ...settings, ...extra }).success, JSON.stringify(extra)).toBe(false);
    }
  });

  it("parses the service fee into basis points without floats", () => {
    expect(serviceFeePctSchema.parse("10")).toBe(1000);
    expect(serviceFeePctSchema.parse("12,5")).toBe(1250);
    expect(serviceFeePctSchema.parse("7.25")).toBe(725);
    expect(serviceFeePctSchema.parse("0")).toBe(0);
    expect(serviceFeePctSchema.parse("15")).toBe(1500);
    for (const bad of ["15,01", "16", "-1", "1.234", "abc", "", "1e1"]) {
      expect(serviceFeePctSchema.safeParse(bad).success, bad).toBe(false);
    }
    expect(basisPointsToPctText(1250)).toBe("12.50");
    expect(basisPointsToPctText(5)).toBe("0.05");
    expect(basisPointsToPctText(1500)).toBe("15.00");
  });

  it("settings bounds: cutoff 0–11, integers only", () => {
    expect(settingsInputSchema.safeParse({ ...settings, businessDayCutoffHour: 12 }).success).toBe(false);
    expect(settingsInputSchema.safeParse({ ...settings, kdsWarnMinutes: 0 }).success).toBe(false);
    expect(settingsInputSchema.safeParse({ ...settings, orderingMode: "open" }).success).toBe(false);
  });

  it("staff PIN must be exactly four digits", () => {
    for (const pin of ["123", "12345", "12a4", " 1234"]) {
      expect(staffCreateInputSchema.safeParse({ name: "Anna", role: "waiter", pin }).success, pin).toBe(false);
    }
  });
});
