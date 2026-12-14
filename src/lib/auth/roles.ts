import "server-only";

/**
 * Staff roles and the role matrix (CLAUDE.md §3.4):
 * admin → every staff surface; waiter → waiter; kitchen → kitchen KDS; bar → bar KDS.
 */

export const STAFF_ROLES = ["admin", "waiter", "kitchen", "bar"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export type StaffSurface = "admin" | "waiter" | "kitchen" | "bar";

/** Roles allowed on each staff surface. */
export const SURFACE_ROLES: Record<StaffSurface, readonly StaffRole[]> = {
  admin: ["admin"],
  waiter: ["waiter", "admin"],
  kitchen: ["kitchen", "admin"],
  bar: ["bar", "admin"],
};

export function isStaffRole(value: unknown): value is StaffRole {
  return typeof value === "string" && (STAFF_ROLES as readonly string[]).includes(value);
}

export function staffLoginPath(slug: string): string {
  return `/r/${slug}/staff/login`;
}

/** Where a role lands after login. */
export function roleHomePath(slug: string, role: StaffRole): string {
  switch (role) {
    case "admin":
      return `/r/${slug}/admin`;
    case "waiter":
      return `/r/${slug}/staff/waiter`;
    case "kitchen":
      return `/r/${slug}/staff/kitchen`;
    case "bar":
      return `/r/${slug}/staff/bar`;
  }
}
