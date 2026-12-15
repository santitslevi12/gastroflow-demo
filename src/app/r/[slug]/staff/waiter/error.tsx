"use client";

import { RouteError } from "@/components/ui/route-states";

/** Also covers the "Pénztári átadólap" page under payments/[paymentId]. */
export default function WaiterError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError surface="staff" reset={reset} />;
}
