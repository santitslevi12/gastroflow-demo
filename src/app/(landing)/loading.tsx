import { Skeleton } from "@/components/ui/skeleton";
import { hu } from "@/lib/i18n/hu";

/** Landing skeleton (CLAUDE.md §8: skeletons, not spinners). */
export default function LandingLoading() {
  return (
    <main className="surface-landing flex-1 bg-background" aria-busy="true">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 py-8 lg:px-8 lg:py-12">
        <span className="sr-only">{hu.admin.common.loading}</span>
        <Skeleton className="h-9 w-48" />
        <Skeleton className="h-20 w-full max-w-3xl" />
        <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
          <Skeleton className="size-80" />
          <Skeleton className="h-48 w-full" />
        </div>
      </div>
    </main>
  );
}
