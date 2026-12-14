/**
 * DEV ONLY: `npm run dev:approve-pending`.
 *
 * Approves every `pending_approval` order of the demo tenant "korzo-bisztro"
 * (see scripts/lib/dev-approve.ts), so KDS testing does not need manual SQL.
 * Refuses to run in production mode or against a restaurant with
 * is_demo = false. Prints how many orders it approved. Then sends best-effort
 * sync pings so open KDS / guest screens refresh at once (the 15 s poll would
 * pick the change up anyway). Runs with `tsx --conditions=react-server` so it
 * can reuse the server-side emitSync.
 */
import { emitSync } from "../src/lib/realtime/emit";
import { kdsTopic, sessionTopic, staffTopic } from "../src/lib/realtime/topics";
import { connectDb, loadLocalEnv } from "./lib/db";
import { approvePendingDemoOrders, DevApproveRefusedError } from "./lib/dev-approve";

const SLUG = "korzo-bisztro";

async function main(): Promise<number> {
  if (process.env.NODE_ENV === "production") {
    console.error("dev:approve-pending is a development tool and refuses to run with NODE_ENV=production.");
    return 1;
  }
  loadLocalEnv();
  const sql = connectDb();
  try {
    const result = await approvePendingDemoOrders(sql, SLUG);
    console.log(`Approved ${result.approved.length} pending order(s) for ${SLUG}.`);
    for (const order of result.approved) console.log(`  #${order.ticketNo}`);

    if (result.approved.length > 0) {
      const topics = [staffTopic(result.restaurantId)];
      for (const order of result.approved) {
        topics.push(sessionTopic(result.restaurantId, order.tableSessionId));
        for (const station of order.stations) topics.push(kdsTopic(result.restaurantId, station));
      }
      await emitSync(topics);
    }
    return 0;
  } catch (error) {
    if (error instanceof DevApproveRefusedError) {
      console.error(error.message);
      return 1;
    }
    console.error("dev:approve-pending failed:", error instanceof Error ? error.message : "unknown error");
    return 1;
  } finally {
    await sql.end({ timeout: 5 });
  }
}

main().then((code) => {
  process.exitCode = code;
});
