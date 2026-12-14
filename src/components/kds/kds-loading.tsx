import { Skeleton } from "@/components/ui/skeleton";
import { hu } from "@/lib/i18n/hu";

/** Route-level loading skeleton for the KDS (no spinner walls, CLAUDE.md §8). */
export function KdsLoading() {
  return (
    <div
      className="surface-kds flex min-h-screen flex-1 flex-col gap-4 bg-background p-4 text-foreground"
      aria-busy="true"
      aria-label={hu.kds.loading}
    >
      <Skeleton className="h-16 w-full" />
      <div className="grid flex-1 grid-cols-3 gap-3">
        {[0, 1, 2].map((column) => (
          <div key={column} className="flex flex-col gap-3">
            <Skeleton className="h-6 w-32" />
            <Skeleton className="h-40 w-full" />
            <Skeleton className="h-40 w-full" />
          </div>
        ))}
      </div>
    </div>
  );
}
