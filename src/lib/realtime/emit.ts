import "server-only";

import { getAdminClient } from "@/lib/supabase/admin";
import { makeSyncPayload, SYNC_EVENT } from "@/lib/realtime/topics";

/**
 * Server-side sync ping after a successful commit (CLAUDE.md §3.3).
 *
 * Decision (DECISIONS.md, Phase 2): pings are sent from Node through the
 * Realtime REST broadcast endpoint (`channel.httpSend`, secret key), never
 * from inside the RPC. Callers invoke this only after the RPC returned, so a
 * ping can never announce a rolled-back change.
 *
 * Best-effort: a failed ping is logged (topic name only, never the payload)
 * and swallowed. The committed change stands; clients still pick it up through
 * the 15 s polling fallback.
 */

const SEND_TIMEOUT_MS = 3_000;

export async function emitSync(topics: readonly string[]): Promise<void> {
  const unique = [...new Set(topics)];
  if (unique.length === 0) return;
  const client = getAdminClient();
  const payload = makeSyncPayload();

  await Promise.all(
    unique.map(async (topic) => {
      const channel = client.channel(topic, { config: { private: false } });
      try {
        await channel.httpSend(SYNC_EVENT, payload, { timeout: SEND_TIMEOUT_MS });
      } catch (error) {
        console.error(
          `emitSync failed for topic ${topic}: ${error instanceof Error ? error.message : "unknown error"}`,
        );
      } finally {
        void client.removeChannel(channel);
      }
    }),
  );
}
