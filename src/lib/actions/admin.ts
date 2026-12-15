"use server";

import type { AdminResult, AdminSaveResult } from "@/lib/admin/types";
import { withAdminActor } from "@/lib/auth/with-staff-actor";
import {
  deactivateCategory,
  deactivateMenuItem,
  deleteModifierGroup,
  deleteModifierOption,
  saveCategory,
  saveMenuItem,
  saveModifierGroup,
  saveModifierOption,
} from "@/lib/services/admin-menu";
import { saveSettings } from "@/lib/services/admin-settings";
import {
  createStaff,
  deactivateStaffMember,
  reactivateStaffMember,
  resetStaffPin,
  updateStaff,
} from "@/lib/services/admin-staff";
import { deactivateTable, regenerateQrToken, saveTable } from "@/lib/services/admin-tables";
import {
  categoryInputSchema,
  idInputSchema,
  menuItemInputSchema,
  modifierGroupInputSchema,
  modifierOptionInputSchema,
  settingsInputSchema,
  staffCreateInputSchema,
  staffPinInputSchema,
  staffUpdateInputSchema,
  tableInputSchema,
} from "@/lib/validation/admin";

/**
 * Admin Server Actions (CLAUDE.md §3.4, §3.6). Thin wrappers: the restaurant
 * and the acting admin always come from the verified `gf_staff` session for
 * the URL slug; inputs are strict Zod schemas. Clients refresh the page data
 * (`router.refresh()`) after a successful result.
 */

// Menu -----------------------------------------------------------------------

export async function saveCategoryAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, categoryInputSchema, input, (actor, data) => saveCategory(actor.restaurantId, data));
}

export async function deactivateCategoryAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => deactivateCategory(actor.restaurantId, data.id));
}

export async function saveMenuItemAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, menuItemInputSchema, input, (actor, data) => saveMenuItem(actor.restaurantId, data));
}

export async function deactivateMenuItemAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => deactivateMenuItem(actor.restaurantId, data.id));
}

export async function saveModifierGroupAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, modifierGroupInputSchema, input, (actor, data) =>
    saveModifierGroup(actor.restaurantId, data),
  );
}

export async function deleteModifierGroupAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => deleteModifierGroup(actor.restaurantId, data.id));
}

export async function saveModifierOptionAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, modifierOptionInputSchema, input, (actor, data) =>
    saveModifierOption(actor.restaurantId, data),
  );
}

export async function deleteModifierOptionAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => deleteModifierOption(actor.restaurantId, data.id));
}

// Tables ---------------------------------------------------------------------

export async function saveTableAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, tableInputSchema, input, (actor, data) => saveTable(actor.restaurantId, data));
}

export async function deactivateTableAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => deactivateTable(actor.restaurantId, data.id));
}

export async function regenerateQrAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) => regenerateQrToken(actor.restaurantId, data.id));
}

// Staff ----------------------------------------------------------------------

export async function createStaffAction(slug: string, input: unknown): Promise<AdminSaveResult> {
  return withAdminActor(slug, staffCreateInputSchema, input, (actor, data) => createStaff(actor.restaurantId, data));
}

export async function updateStaffAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, staffUpdateInputSchema, input, (actor, data) =>
    updateStaff(actor.restaurantId, actor.staffId, data),
  );
}

export async function resetStaffPinAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, staffPinInputSchema, input, (actor, data) =>
    resetStaffPin(actor.restaurantId, data.id, data.pin),
  );
}

export async function deactivateStaffAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, idInputSchema, input, (actor, data) =>
    deactivateStaffMember(actor.restaurantId, actor.staffId, data.id),
  );
}

export async function reactivateStaffAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, staffPinInputSchema, input, (actor, data) =>
    reactivateStaffMember(actor.restaurantId, data.id, data.pin),
  );
}

// Settings -------------------------------------------------------------------

export async function saveSettingsAction(slug: string, input: unknown): Promise<AdminResult> {
  return withAdminActor(slug, settingsInputSchema, input, (actor, data) => saveSettings(actor.restaurantId, data));
}
