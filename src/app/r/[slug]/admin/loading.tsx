import { Skeleton } from "@/components/ui/skeleton";
import { hu } from "@/lib/i18n/hu";

/** Admin section skeleton (CLAUDE.md §8: skeletons, not spinners). */
export default function AdminLoading() {
  return (
    <div className="grid max-w-5xl gap-4" aria-busy="true">
      <span className="sr-only">{hu.admin.common.loading}</span>
      <Skeleton className="h-8 w-56" />
      <Skeleton className="h-4 w-96 max-w-full" />
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
