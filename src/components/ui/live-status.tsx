import { cn } from "cn";
import type { RealtimeStatus } from "@/lib/supabase/realtime-client";

/**
 * Small connection indicator for live surfaces (CLAUDE.md §3.3). Labels come
 * from the caller's i18n dictionary.
 */
export interface LiveStatusLabels {
  live: string;
  connecting: string;
  disconnected: string;
}

export function LiveStatus({
  status,
  labels,
  className,
}: {
  status: RealtimeStatus;
  labels: LiveStatusLabels;
  className?: string;
}) {
  return (
    <p
      role="status"
      aria-live="polite"
      className={cn("inline-flex items-center gap-1.5 text-xs text-muted-foreground", className)}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full",
          status === "live" && "bg-success",
          status === "connecting" && "bg-muted-foreground",
          status === "disconnected" && "bg-warning",
        )}
      />
      {labels[status]}
    </p>
  );
}
