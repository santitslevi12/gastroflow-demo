"use client";

import { RouteError } from "@/components/ui/route-states";

export default function KitchenError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError surface="kds" reset={reset} />;
}
