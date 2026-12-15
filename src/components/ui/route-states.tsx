"use client";

import { RotateCw } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { hu } from "@/lib/i18n/hu";

const t = hu.routeStates;

type Surface = "guest" | "staff" | "kds";

const SURFACE_CLASS: Record<Surface, string> = {
  guest: "surface-guest",
  staff: "surface-staff",
  kds: "surface-kds",
};

/**
 * Route-level error state (CLAUDE.md §8): calm Hungarian message and a retry
 * that re-renders the segment. No error details are shown.
 */
export function RouteError({ surface, reset }: { surface: Surface; reset: () => void }) {
  return (
    <div
      className={cn(
        SURFACE_CLASS[surface],
        "flex min-h-dvh flex-1 flex-col items-center justify-center bg-background px-4 text-foreground",
      )}
    >
      <div role="alert" className="grid w-full max-w-sm gap-3 text-center">
        <p className={cn("font-medium", surface === "kds" ? "text-xl" : "text-base")}>{t.error}</p>
        <p className="text-sm text-muted-foreground">{t.errorHint}</p>
        <div>
          <Button
            variant="outline"
            className={surface === "kds" ? "h-12 px-4 text-base" : "h-11 px-4"}
            onClick={reset}
          >
            <RotateCw strokeWidth={1.5} aria-hidden />
            {t.retry}
          </Button>
        </div>
      </div>
    </div>
  );
}

/** Guest menu skeleton: sticky header, filter row, editorial rows (360–430 px). */
export function GuestRouteLoading() {
  return (
    <div className="surface-guest flex min-h-dvh flex-1 flex-col bg-background" aria-busy="true">
      <span className="sr-only">{t.loading}</span>
      <div className="border-b border-border">
        <div className="mx-auto grid w-full max-w-[430px] gap-3 px-4 py-3">
          <Skeleton className="h-6 w-48" />
          <Skeleton className="h-4 w-24" />
          <Skeleton className="h-9 w-full" />
        </div>
      </div>
      <div className="mx-auto grid w-full max-w-[430px] gap-6 px-4 py-6">
        <Skeleton className="h-11 w-40" />
        {[0, 1, 2, 3, 4].map((row) => (
          <div key={row} className="grid gap-2">
            <Skeleton className="h-5 w-2/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-20" />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Staff skeleton (login and waiter): header bar plus a content block. */
export function StaffRouteLoading({ variant }: { variant: "login" | "waiter" }) {
  return (
    <div className="surface-staff flex min-h-dvh flex-1 flex-col bg-background" aria-busy="true">
      <span className="sr-only">{t.loading}</span>
      <div className="grid gap-2 border-b border-border bg-surface px-4 py-3">
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-4 w-24" />
      </div>
      {variant === "login" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-8">
          <Skeleton className="h-6 w-64" />
          <div className="grid w-full max-w-72 grid-cols-3 gap-3">
            {Array.from({ length: 12 }, (_, key) => (
              <Skeleton key={key} className="h-16" />
            ))}
          </div>
        </div>
      ) : (
        <div className="grid gap-3 p-4">
          <Skeleton className="h-12 w-full" />
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4">
            {Array.from({ length: 8 }, (_, key) => (
              <Skeleton key={key} className="h-24" />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
