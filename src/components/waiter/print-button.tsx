"use client";

import { Printer } from "lucide-react";
import { Button } from "@/components/ui/button";

export function PrintButton({ label }: { label: string }) {
  return (
    <Button className="h-11" onClick={() => window.print()}>
      <Printer strokeWidth={1.5} aria-hidden />
      {label}
    </Button>
  );
}
