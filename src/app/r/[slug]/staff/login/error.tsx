"use client";

import { RouteError } from "@/components/ui/route-states";

export default function StaffLoginError({ reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <RouteError surface="staff" reset={reset} />;
}
