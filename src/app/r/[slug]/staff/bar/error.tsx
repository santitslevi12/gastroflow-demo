"use client";

import { RouteError } from "@/components/ui/route-states";

export default function BarError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError surface="kds" reset={reset} />;
}
