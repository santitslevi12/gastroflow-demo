import type { GuestItemDisplayStatus } from "@/lib/guest/types";

/**
 * Guest-facing status of one order line (Asztal rendelései). Order-level
 * states win over item states; a held course shows "Várakoztatva" until fired.
 */
export function guestItemStatus(
  orderStatus: "pending_approval" | "active" | "rejected" | "completed",
  item: {
    itemStatus: "queued" | "preparing" | "ready" | "served" | "cancelled";
    courseStatus: "held" | "fired";
  },
): GuestItemDisplayStatus {
  if (orderStatus === "rejected") return "rejected";
  if (item.itemStatus === "cancelled") return "cancelled";
  if (orderStatus === "pending_approval") return "pending_approval";
  if (item.itemStatus === "queued" && item.courseStatus === "held") return "held";
  return item.itemStatus;
}
