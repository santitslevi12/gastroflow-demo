/**
 * Business day (CLAUDE.md §7): "Ma" runs from today's cutoff hour (restaurant
 * timezone) to the next day's cutoff. Before the cutoff, "Ma" is still the
 * previous business day. DST-safe: boundaries are computed as wall-clock times
 * in the restaurant timezone, so a business day can be 23 or 25 hours long.
 * Pure (Intl only), no dependencies.
 */

export type BusinessDate = string; // "YYYY-MM-DD"
export type RangeKind = "today" | "yesterday" | "last7";

export interface InstantRange {
  /** Inclusive start. */
  from: Date;
  /** Exclusive end. */
  to: Date;
}

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let cached = formatterCache.get(timeZone);
  if (!cached) {
    cached = new Intl.DateTimeFormat("en-US", {
      timeZone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    formatterCache.set(timeZone, cached);
  }
  return cached;
}

interface WallClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function wallClock(instant: number, timeZone: string): WallClock {
  const parts: Record<string, number> = {};
  for (const part of formatter(timeZone).formatToParts(new Date(instant))) {
    if (part.type !== "literal") parts[part.type] = Number(part.value);
  }
  return {
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour === 24 ? 0 : parts.hour,
    minute: parts.minute,
    second: parts.second,
  };
}

/** UTC offset (ms) of `timeZone` at `instant`. */
function offsetAt(instant: number, timeZone: string): number {
  const wall = wallClock(instant, timeZone);
  const asUtc = Date.UTC(wall.year, wall.month - 1, wall.day, wall.hour, wall.minute, wall.second);
  return asUtc - Math.floor(instant / 1000) * 1000;
}

/**
 * The instant at which the wall clock in `timeZone` shows date `date` at
 * `hour`:00. A wall time skipped by a DST jump resolves to the first valid
 * instant after it.
 */
export function zonedHourToInstant(date: BusinessDate, hour: number, timeZone: string): Date {
  const { year, month, day } = parseDate(date);
  const naive = Date.UTC(year, month - 1, day, hour);
  let instant = naive - offsetAt(naive, timeZone);
  const second = naive - offsetAt(instant, timeZone);
  if (second !== instant) instant = Math.max(instant, second);
  return new Date(instant);
}

function parseDate(date: BusinessDate): { year: number; month: number; day: number } {
  const match = DATE_RE.exec(date);
  if (!match) throw new RangeError("date must be YYYY-MM-DD");
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) {
    throw new RangeError("invalid calendar date");
  }
  return { year, month, day };
}

export function isBusinessDate(value: unknown): value is BusinessDate {
  if (typeof value !== "string") return false;
  try {
    parseDate(value);
    return true;
  } catch {
    return false;
  }
}

function formatDate(year: number, month: number, day: number): BusinessDate {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function addDays(date: BusinessDate, days: number): BusinessDate {
  const { year, month, day } = parseDate(date);
  const shifted = new Date(Date.UTC(year, month - 1, day + days));
  return formatDate(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

function assertCutoff(cutoffHour: number): void {
  if (!Number.isInteger(cutoffHour) || cutoffHour < 0 || cutoffHour > 11) {
    throw new RangeError("cutoff hour must be an integer 0–11");
  }
}

/** The business date that `now` belongs to. */
export function businessDateOf(now: Date, timeZone: string, cutoffHour: number): BusinessDate {
  assertCutoff(cutoffHour);
  const wall = wallClock(now.getTime(), timeZone);
  const date = formatDate(wall.year, wall.month, wall.day);
  return wall.hour < cutoffHour ? addDays(date, -1) : date;
}

/** [cutoff of `date`, cutoff of the next day) as instants. */
export function businessDayRange(date: BusinessDate, timeZone: string, cutoffHour: number): InstantRange {
  assertCutoff(cutoffHour);
  return {
    from: zonedHourToInstant(date, cutoffHour, timeZone),
    to: zonedHourToInstant(addDays(date, 1), cutoffHour, timeZone),
  };
}

/** Ma / Tegnap / Elmúlt 7 nap (the last 7 business days, today included). */
export function rangeFor(kind: RangeKind, now: Date, timeZone: string, cutoffHour: number): InstantRange {
  const today = businessDateOf(now, timeZone, cutoffHour);
  switch (kind) {
    case "today":
      return businessDayRange(today, timeZone, cutoffHour);
    case "yesterday":
      return businessDayRange(addDays(today, -1), timeZone, cutoffHour);
    case "last7":
      return {
        from: businessDayRange(addDays(today, -6), timeZone, cutoffHour).from,
        to: businessDayRange(today, timeZone, cutoffHour).to,
      };
  }
}
