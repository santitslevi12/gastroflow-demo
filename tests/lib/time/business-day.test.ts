import { describe, expect, it } from "vitest";
import {
  addDays,
  businessDateOf,
  businessDayRange,
  isBusinessDate,
  rangeFor,
  zonedHourToInstant,
} from "@/lib/time/business-day";

const TZ = "Europe/Budapest";
const HOUR = 60 * 60 * 1000;

describe("business day", () => {
  it("before the cutoff, 'today' is still the previous business day", () => {
    // 2026-12-15 03:30 CET = 02:30Z (cutoff 4) → 2026-12-14
    expect(businessDateOf(new Date("2026-12-15T02:30:00Z"), TZ, 4)).toBe("2026-12-14");
    // 04:00 CET exactly → new business day
    expect(businessDateOf(new Date("2026-12-15T03:00:00Z"), TZ, 4)).toBe("2026-12-15");
    // 23:59 CET
    expect(businessDateOf(new Date("2026-12-15T22:59:00Z"), TZ, 4)).toBe("2026-12-15");
  });

  it("cutoff 0 is the plain calendar day in the restaurant timezone", () => {
    expect(businessDateOf(new Date("2026-12-14T23:30:00Z"), TZ, 0)).toBe("2026-12-15");
    expect(businessDayRange("2026-12-15", TZ, 0)).toEqual({
      from: new Date("2026-12-14T23:00:00Z"),
      to: new Date("2026-12-15T23:00:00Z"),
    });
  });

  it("winter and summer days are 24 h with the right UTC offsets", () => {
    expect(businessDayRange("2026-12-15", TZ, 4)).toEqual({
      from: new Date("2026-12-15T03:00:00Z"),
      to: new Date("2026-12-16T03:00:00Z"),
    });
    expect(businessDayRange("2026-07-01", TZ, 4)).toEqual({
      from: new Date("2026-07-01T02:00:00Z"),
      to: new Date("2026-07-02T02:00:00Z"),
    });
  });

  it("the fall-back business day (2026-10-24 → 25) lasts 25 hours", () => {
    const range = businessDayRange("2026-10-24", TZ, 4);
    expect(range.from).toEqual(new Date("2026-10-24T02:00:00Z"));
    expect(range.to).toEqual(new Date("2026-10-25T03:00:00Z"));
    expect(range.to.getTime() - range.from.getTime()).toBe(25 * HOUR);
  });

  it("the spring-forward business day (2027-03-27 → 28) lasts 23 hours", () => {
    const range = businessDayRange("2027-03-27", TZ, 4);
    expect(range.from).toEqual(new Date("2027-03-27T03:00:00Z"));
    expect(range.to).toEqual(new Date("2027-03-28T02:00:00Z"));
    expect(range.to.getTime() - range.from.getTime()).toBe(23 * HOUR);
  });

  it("a cutoff inside the skipped hour resolves to the first valid instant", () => {
    // 2027-03-28 02:00 local does not exist; 03:00 CEST = 01:00Z
    expect(zonedHourToInstant("2027-03-28", 2, TZ)).toEqual(new Date("2027-03-28T01:00:00Z"));
    // 2026-10-25 02:00 local happens twice; the CEST one (00:00Z) comes first
    expect(zonedHourToInstant("2026-10-25", 2, TZ).getTime()).toBeLessThanOrEqual(new Date("2026-10-25T01:00:00Z").getTime());
  });

  it("consecutive business days tile without gaps across DST", () => {
    let date = "2026-10-20";
    for (let i = 0; i < 160; i++) {
      const next = addDays(date, 1);
      expect(businessDayRange(date, TZ, 4).to).toEqual(businessDayRange(next, TZ, 4).from);
      date = next;
    }
  });

  it("Ma / Tegnap / Elmúlt 7 nap", () => {
    const now = new Date("2026-12-15T02:30:00Z"); // 03:30 local, business day 2026-12-14
    expect(rangeFor("today", now, TZ, 4)).toEqual(businessDayRange("2026-12-14", TZ, 4));
    expect(rangeFor("yesterday", now, TZ, 4)).toEqual(businessDayRange("2026-12-13", TZ, 4));
    expect(rangeFor("last7", now, TZ, 4)).toEqual({
      from: businessDayRange("2026-12-08", TZ, 4).from,
      to: businessDayRange("2026-12-14", TZ, 4).to,
    });
  });

  it("validates dates and cutoff hours", () => {
    expect(isBusinessDate("2026-02-29")).toBe(false);
    expect(isBusinessDate("2028-02-29")).toBe(true);
    expect(isBusinessDate("2026-1-1")).toBe(false);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(() => businessDayRange("2026-12-15", TZ, 12)).toThrow(RangeError);
    expect(() => businessDateOf(new Date(), TZ, -1)).toThrow(RangeError);
  });
});
