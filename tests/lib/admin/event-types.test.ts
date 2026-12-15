import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { EVENT_TYPES } from "@/lib/admin/event-types";
import { hu } from "@/lib/i18n/hu";
import { VOID_REASONS } from "@/lib/kds/types";
import { SERVICE_CALL_REASONS } from "@/lib/validation/guest";
import { REFUND_REASONS, REJECT_REASONS } from "@/lib/waiter/types";

const MIGRATIONS = path.resolve(__dirname, "../../../supabase/migrations");

/** Splits on commas that are not inside parentheses or string literals. */
function splitTopLevel(text: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let quoted = false;
  let current = "";
  for (const char of text) {
    if (char === "'") quoted = !quoted;
    if (!quoted && char === "(") depth++;
    if (!quoted && char === ")") depth--;
    if (!quoted && depth === 0 && char === ",") {
      parts.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  parts.push(current.trim());
  return parts;
}

/** Event types written by `insert into public.order_events (...) values (...)` in every migration. */
function eventTypesInMigrations(): Set<string> {
  const found = new Set<string>();
  const insert = /insert\s+into\s+public\.order_events\s*\(([^)]*)\)\s*values\s*\(/gi;
  for (const file of readdirSync(MIGRATIONS).filter((name) => name.endsWith(".sql"))) {
    const source = readFileSync(path.join(MIGRATIONS, file), "utf8");
    for (const match of source.matchAll(insert)) {
      const columns = match[1].split(",").map((column) => column.trim());
      const index = columns.indexOf("event_type");
      expect(index, `${file}: order_events insert without event_type`).toBeGreaterThanOrEqual(0);
      // Read the balanced VALUES (...) body.
      let depth = 1;
      let end = match.index + match[0].length;
      let quoted = false;
      for (; end < source.length && depth > 0; end++) {
        const char = source[end];
        if (char === "'") quoted = !quoted;
        if (!quoted && char === "(") depth++;
        if (!quoted && char === ")") depth--;
      }
      const values = splitTopLevel(source.slice(match.index + match[0].length, end - 1));
      const expression = values[index];
      const literals = [...expression.matchAll(/then\s+'([a-z_]+)'|else\s+'([a-z_]+)'|^'([a-z_]+)'$/g)].map(
        (literal) => literal[1] ?? literal[2] ?? literal[3],
      );
      expect(literals.length, `${file}: unreadable event_type expression "${expression}"`).toBeGreaterThan(0);
      for (const literal of literals) found.add(literal);
    }
  }
  return found;
}

describe("event log labels", () => {
  it("every event type written by a migration is in EVENT_TYPES", () => {
    const found = eventTypesInMigrations();
    expect(found.size).toBeGreaterThanOrEqual(14);
    for (const type of found) expect(EVENT_TYPES, `missing event type ${type}`).toContain(type);
  });

  it("every event type has a Hungarian label", () => {
    for (const type of EVENT_TYPES) {
      expect(hu.admin.events.types[type], `label for ${type}`).toMatch(/\S/);
    }
  });

  it("every reason code (void, reject, refund, service call) has a Hungarian label", () => {
    for (const reason of [...VOID_REASONS, ...REJECT_REASONS, ...REFUND_REASONS, ...SERVICE_CALL_REASONS]) {
      expect(hu.admin.events.reasons[reason], `label for reason ${reason}`).toMatch(/\S/);
    }
    for (const reason of VOID_REASONS) expect(hu.admin.overview.voidReasons[reason]).toMatch(/\S/);
  });
});
