"use client";

import { Button } from "@/components/ui/button";
import { hu } from "@/lib/i18n/hu";

/** Admin section error state with retry (CLAUDE.md §8). No error details are shown. */
export default function AdminError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div role="alert" className="grid max-w-xl gap-3 rounded-lg border border-danger bg-danger-tint p-4">
      <p className="text-sm font-medium text-danger">{hu.admin.common.loadError}</p>
      <div>
        <Button variant="outline" className="h-10" onClick={reset}>
          {hu.admin.common.retry}
        </Button>
      </div>
    </div>
  );
}
