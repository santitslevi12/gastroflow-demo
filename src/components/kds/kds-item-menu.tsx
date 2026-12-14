"use client";

import { Ban, Ellipsis, Printer } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { hu } from "@/lib/i18n/hu";

/** The "…" menu: "Sztornó" lives only here (CLAUDE.md §5.5), optionally "Nyomtatás". */
export function KdsMoreMenu({
  label,
  onVoid,
  onPrint,
  disabled,
}: {
  label: string;
  onVoid: () => void;
  onPrint?: () => void;
  disabled?: boolean;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="size-12 shrink-0" aria-label={label} disabled={disabled}>
          <Ellipsis strokeWidth={1.5} className="size-5" aria-hidden />
        </Button>
      </DropdownMenuTrigger>
      {/* Portaled to <body>: re-apply the KDS tokens on the content itself. */}
      <DropdownMenuContent align="end" className="surface-kds min-w-48">
        {onPrint ? (
          <DropdownMenuItem className="min-h-12 text-base" onSelect={onPrint}>
            <Printer strokeWidth={1.5} aria-hidden />
            {hu.kds.actions.print}
          </DropdownMenuItem>
        ) : null}
        <DropdownMenuItem variant="destructive" className="min-h-12 text-base" onSelect={onVoid}>
          <Ban strokeWidth={1.5} aria-hidden />
          {hu.kds.actions.void}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
