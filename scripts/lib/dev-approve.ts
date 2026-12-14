import type { Db } from "./db";

/**
 * Dev-only helper behind `npm run dev:approve-pending` (Phase 3): flips every
 * `pending_approval` order of a DEMO restaurant to `active`, so the KDS can be
 * exercised before the waiter approval flow exists (Phase 4A).
 *
 * Lives under scripts/ on purpose: nothing in src/ may import it (enforced by
 * tests/security/static-boundaries.test.ts).
 *
 * One transaction:
 *   - refuses unless the restaurant exists and `is_demo = true`;
 *   - locks the pending orders;
 *   - sets them `active` (no staff approver: approved_by/approved_at stay null);
 *   - resets `fired_at = now()` on their fired items, mirroring the Phase 4A
 *     rule so KDS timers start at approval;
 *   - writes one `order_events` row per order: actor 'system',
 *     event 'order_approved', reason 'dev script'.
 */

export class DevApproveRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DevApproveRefusedError";
  }
}

export interface DevApproveResult {
  restaurantId: string;
  approved: { orderId: string; ticketNo: number; tableSessionId: string; stations: ("kitchen" | "bar")[] }[];
}

export async function approvePendingDemoOrders(sql: Db, slug: string): Promise<DevApproveResult> {
  return sql.begin(async (tx) => {
    const [restaurant] = await tx<{ id: string; is_demo: boolean }[]>`
      select id, is_demo from public.restaurants where slug = ${slug} for no key update
    `;
    if (!restaurant) throw new DevApproveRefusedError(`Restaurant "${slug}" not found.`);
    if (!restaurant.is_demo) {
      throw new DevApproveRefusedError(`Restaurant "${slug}" is not a demo restaurant (is_demo = false). Refusing.`);
    }

    const orders = await tx<{ id: string; ticket_no: number; table_session_id: string }[]>`
      select id, ticket_no, table_session_id
        from public.orders
       where restaurant_id = ${restaurant.id} and status = 'pending_approval'
       order by ticket_no
         for update
    `;

    const approved: DevApproveResult["approved"] = [];
    for (const order of orders) {
      await tx`
        update public.orders set status = 'active'
         where restaurant_id = ${restaurant.id} and id = ${order.id}
      `;
      const stations = await tx<{ station: "kitchen" | "bar" }[]>`
        update public.order_items
           set fired_at = now()
         where restaurant_id = ${restaurant.id} and order_id = ${order.id} and course_status = 'fired'
        returning station
      `;
      await tx`
        insert into public.order_events
          (restaurant_id, order_id, table_session_id, actor_type, event_type, reason, payload)
        values (
          ${restaurant.id}, ${order.id}, ${order.table_session_id}, 'system', 'order_approved', 'dev script',
          ${tx.json({ ticket_no: order.ticket_no, source: "dev_script" })}
        )
      `;
      approved.push({
        orderId: order.id,
        ticketNo: order.ticket_no,
        tableSessionId: order.table_session_id,
        stations: [...new Set(stations.map((row) => row.station))].sort(),
      });
    }
    return { restaurantId: restaurant.id, approved };
  });
}
