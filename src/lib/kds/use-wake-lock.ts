"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Screen Wake Lock toggle with a graceful fallback. The lock is released by
 * the browser when the tab is hidden, so it is re-acquired on visibility.
 */
export type WakeLockState = "off" | "on" | "unsupported" | "failed";

interface WakeLockSentinelLike {
  release(): Promise<void>;
  addEventListener(type: "release", listener: () => void): void;
}

interface WakeLockApi {
  request(type: "screen"): Promise<WakeLockSentinelLike>;
}

function wakeLockApi(): WakeLockApi | null {
  if (typeof navigator === "undefined") return null;
  const api = (navigator as Navigator & { wakeLock?: WakeLockApi }).wakeLock;
  return api && typeof api.request === "function" ? api : null;
}

export function useWakeLock(): { state: WakeLockState; toggle: () => void } {
  const [state, setState] = useState<WakeLockState>("off");
  const wanted = useRef(false);
  const sentinel = useRef<WakeLockSentinelLike | null>(null);

  const acquire = useCallback(async () => {
    const api = wakeLockApi();
    if (!api) {
      wanted.current = false;
      setState("unsupported");
      return;
    }
    try {
      const lock = await api.request("screen");
      sentinel.current = lock;
      lock.addEventListener("release", () => {
        if (sentinel.current === lock) sentinel.current = null;
      });
      setState("on");
    } catch {
      wanted.current = false;
      setState("failed");
    }
  }, []);

  const toggle = useCallback(() => {
    if (wanted.current) {
      wanted.current = false;
      const lock = sentinel.current;
      sentinel.current = null;
      void lock?.release().catch(() => {});
      setState("off");
      return;
    }
    wanted.current = true;
    void acquire();
  }, [acquire]);

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible" && wanted.current && sentinel.current === null) void acquire();
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      void sentinel.current?.release().catch(() => {});
    };
  }, [acquire]);

  return { state, toggle };
}
