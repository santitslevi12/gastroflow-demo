"use client";

import { useEffect, useRef, useState } from "react";
import { subscribeBroadcast, type RealtimeStatus } from "@/lib/supabase/realtime-client";
import { createRefetchScheduler } from "@/lib/realtime/refetch-scheduler";

/**
 * Client hook for live refetch (CLAUDE.md §3.3).
 *
 * - Subscribes to one or more Broadcast topics (null entries are skipped).
 *   Pings are untrusted and only trigger a debounced (≥ 300 ms) refetch from an
 *   authenticated server endpoint.
 * - Full refetch on (re)subscribe, on visibilitychange → visible, and on
 *   `online`.
 * - Background polling every 15 s, always on, as the fallback.
 * - Status: "live" when every topic is subscribed, "disconnected" when any
 *   topic dropped (the client reconnects by itself), otherwise "connecting".
 */
export interface LiveSyncState {
  status: RealtimeStatus;
}

export const LIVE_SYNC_POLL_MS = 15_000;

type TopicInput = string | null | undefined;

function combineStatus(statuses: RealtimeStatus[]): RealtimeStatus {
  if (statuses.length === 0) return "live";
  if (statuses.some((status) => status === "disconnected")) return "disconnected";
  if (statuses.every((status) => status === "live")) return "live";
  return "connecting";
}

export function useLiveSync(
  topics: TopicInput | readonly TopicInput[],
  refetch: () => void | Promise<void>,
): LiveSyncState {
  const refetchRef = useRef(refetch);
  useEffect(() => {
    refetchRef.current = refetch;
  }, [refetch]);

  const list = (Array.isArray(topics) ? topics : [topics]).filter(
    (topic): topic is string => typeof topic === "string" && topic.length > 0,
  );
  const topicsKey = [...new Set(list)].sort().join("|");

  const [status, setStatus] = useState<RealtimeStatus>(() => (list.length === 0 ? "live" : "connecting"));

  useEffect(() => {
    const scheduler = createRefetchScheduler(() => refetchRef.current());
    const topicList = topicsKey === "" ? [] : topicsKey.split("|");
    const statuses = new Map<string, RealtimeStatus>(topicList.map((topic) => [topic, "connecting"]));
    const publish = () => setStatus(combineStatus([...statuses.values()]));

    // subscribeBroadcast reports "connecting" right away, then live/disconnected.
    const unsubscribers = topicList.map((topic) =>
      subscribeBroadcast(
        topic,
        () => scheduler.request(),
        (next) => {
          const previous = statuses.get(topic);
          statuses.set(topic, next);
          publish();
          // Full refetch on every (re)subscribe: pings may have been missed.
          if (next === "live" && previous !== "live") scheduler.request();
        },
      ),
    );

    const onVisibility = () => {
      if (document.visibilityState === "visible") scheduler.request();
    };
    const onOnline = () => scheduler.request();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("online", onOnline);
    const poll = setInterval(() => scheduler.request(), LIVE_SYNC_POLL_MS);

    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("online", onOnline);
      for (const unsubscribe of unsubscribers) unsubscribe();
      scheduler.dispose();
    };
  }, [topicsKey]);

  return { status };
}
