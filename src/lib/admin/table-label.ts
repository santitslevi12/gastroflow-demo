import { hu } from "@/lib/i18n/hu";

/** Display name of a table: its label, or "Asztal {szám}". Usable from server and client components. */
export function tableLabel(table: { label: string | null; number: number }): string {
  return table.label ?? hu.admin.tables.fallbackLabel(table.number);
}
