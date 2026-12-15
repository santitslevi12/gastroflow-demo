"use client";

import { RouteError } from "@/components/ui/route-states";

export default function GuestError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError surface="guest" reset={reset} />;
}
