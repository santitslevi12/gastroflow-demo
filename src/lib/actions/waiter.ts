"use server";

import type { z } from "zod";
import { requireStaffForAction, StaffAuthError } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import type { StaffIdentity } from "@/lib/auth/session";
import {
  approveOrder,
  closeTable,
  fireCourse,
  openTable,
  rejectOrder,
  resolveServiceCall,
  setQrOrdering,
  setServed,
  submitWaiterOrder,
  transferTable,
} from "@/lib/services/waiter";
import {
  fireCourseInputSchema,
  openTableInputSchema,
  orderDecisionInputSchema,
  qrInputSchema,
  rejectInputSchema,
  servedInputSchema,
  serviceCallInputSchema,
  sessionInputSchema,
  transferInputSchema,
  waiterOrderInputSchema,
} from "@/lib/validation/waiter";
import type {
  ApproveResult,
  CloseResult,
  FireCourseResult,
  OpenTableResult,
  QrResult,
  ServedResult,
  SimpleResult,
  TransferResult,
  WaiterFailure,
  WaiterOrderResult,
} from "@/lib/waiter/types";

/**
 * Waiter Server Actions (CLAUDE.md §3.4, §3.6). Thin wrappers: the restaurant
 * and the acting staff user always come from the verified `gf_staff` session
 * for the URL slug (waiter or admin); input is parsed with strict Zod schemas;
 * the RPCs re-check tenant, role and state.
 */

type Actor = { restaurantId: string; staffId: string };

async function withActor<S extends z.ZodType, R>(
  slug: unknown,
  schema: S,
  input: unknown,
  run: (actor: Actor, data: z.infer<S>) => Promise<R>,
): Promise<R | WaiterFailure> {
  if (typeof slug !== "string") return { ok: false, code: "invalid_input" };
  let identity: StaffIdentity;
  try {
    identity = await requireStaffForAction({ slug, roles: SURFACE_ROLES.waiter });
  } catch (error) {
    if (error instanceof StaffAuthError) return { ok: false, code: error.status === 401 ? "unauthorized" : "forbidden" };
    throw error;
  }
  const parsed = schema.safeParse(input);
  if (!parsed.success) return { ok: false, code: "invalid_input" };
  return run({ restaurantId: identity.restaurant.id, staffId: identity.staffId }, parsed.data);
}

export async function openTableAction(slug: string, input: unknown): Promise<OpenTableResult> {
  return withActor(slug, openTableInputSchema, input, (actor, data) => openTable({ ...actor, ...data }));
}

export async function setQrOrderingAction(slug: string, input: unknown): Promise<QrResult> {
  return withActor(slug, qrInputSchema, input, (actor, data) => setQrOrdering({ ...actor, ...data }));
}

export async function approveOrderAction(slug: string, input: unknown): Promise<ApproveResult> {
  return withActor(slug, orderDecisionInputSchema, input, (actor, data) => approveOrder({ ...actor, ...data }));
}

export async function rejectOrderAction(slug: string, input: unknown): Promise<ApproveResult> {
  return withActor(slug, rejectInputSchema, input, (actor, data) => rejectOrder({ ...actor, ...data }));
}

export async function fireCourseAction(slug: string, input: unknown): Promise<FireCourseResult> {
  return withActor(slug, fireCourseInputSchema, input, (actor, data) => fireCourse({ ...actor, ...data }));
}

export async function transferTableAction(slug: string, input: unknown): Promise<TransferResult> {
  return withActor(slug, transferInputSchema, input, (actor, data) => transferTable({ ...actor, ...data }));
}

export async function resolveServiceCallAction(slug: string, input: unknown): Promise<SimpleResult> {
  return withActor(slug, serviceCallInputSchema, input, (actor, data) => resolveServiceCall({ ...actor, ...data }));
}

export async function closeTableAction(slug: string, input: unknown): Promise<CloseResult> {
  return withActor(slug, sessionInputSchema, input, (actor, data) => closeTable({ ...actor, ...data }));
}

export async function setServedAction(slug: string, input: unknown): Promise<ServedResult> {
  return withActor(slug, servedInputSchema, input, (actor, data) => setServed({ ...actor, ...data }));
}

export async function submitWaiterOrderAction(slug: string, input: unknown): Promise<WaiterOrderResult> {
  return withActor(slug, waiterOrderInputSchema, input, (actor, data) => submitWaiterOrder({ ...actor, ...data }));
}
