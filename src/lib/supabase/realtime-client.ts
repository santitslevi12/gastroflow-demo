import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { getPublicEnv } from "@/lib/env";
import { SYNC_EVENT, syncPayloadSchema, type SyncPayload } from "@/lib/realtime/topics";

/**
 * The ONLY browser-side Supabase usage (CLAUDE.md §3.1, §3.3): Realtime
 * Broadcast subscriptions with the publishable key.
 *
 * The client itself is deliberately not exported, so browser code cannot reach
 * `.from()` or `.rpc()`. Even if it could, the database denies the publishable
 * key everything (RLS with no policies + revoked grants).
 *
 * Pings are untrusted: the payload is validated and only signals "refetch".
 */

export type RealtimeStatus = "connecting" | "live" | "disconnected";

let realtimeClient: SupabaseClient | undefined;

function getRealtimeClient(): SupabaseClient {
  if (!realtimeClient) {
    const env = getPublicEnv();
    realtimeClient = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });
  }
  return realtimeClient;
}

/**
 * Subscribe to sync pings on one topic. Returns an unsubscribe function.
 */
export function subscribeBroadcast(
  topic: string,
  onSync: (payload: SyncPayload) => void,
  onStatus?: (status: RealtimeStatus) => void,
): () => void {
  const client = getRealtimeClient();
  onStatus?.("connecting");

  const channel = client
    .channel(topic, { config: { broadcast: { self: false } } })
    .on("broadcast", { event: SYNC_EVENT }, (message) => {
      const parsed = syncPayloadSchema.safeParse(message.payload);
      if (parsed.success) onSync(parsed.data);
    })
    .subscribe((status) => {
      if (status === "SUBSCRIBED") onStatus?.("live");
      else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
        onStatus?.("disconnected");
      }
    });

  return () => {
    void client.removeChannel(channel);
  };
}
