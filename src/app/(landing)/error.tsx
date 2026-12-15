"use client";

import { Button } from "@/components/ui/button";
import { hu } from "@/lib/i18n/hu";

/** Landing error state with retry (CLAUDE.md §8). No error details are shown. */
export default function LandingError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="surface-landing flex flex-1 items-center justify-center bg-background p-6">
      <div role="alert" className="grid max-w-md gap-3 rounded-lg border border-border bg-surface p-5">
        <h1 className="text-lg font-semibold">{hu.landing.title}</h1>
        <p className="text-sm text-muted-foreground">{hu.admin.common.loadError}</p>
        <div>
          <Button variant="outline" className="h-10" onClick={reset}>
            {hu.admin.common.retry}
          </Button>
        </div>
      </div>
    </main>
  );
}
