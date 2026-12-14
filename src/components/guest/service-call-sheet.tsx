"use client";

import { CheckIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { GuestDictionary } from "@/lib/i18n/hu";
import { SERVICE_CALL_REASONS, type ServiceCallReason } from "@/lib/validation/guest";

export type CallState = Partial<Record<ServiceCallReason, "sending" | "error">>;

/** Service calls (CLAUDE.md §3.7): one open call per reason; an open one shows "Jelezve a pincérnek". */
export function ServiceCallSheet({
  open,
  onOpenChange,
  t,
  openCalls,
  callState,
  onCall,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  t: GuestDictionary;
  openCalls: readonly ServiceCallReason[];
  callState: CallState;
  onCall: (reason: ServiceCallReason) => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        closeLabel={t.close}
        className="surface-guest mx-auto w-full max-w-[430px] gap-0 rounded-t-lg bg-surface p-0"
      >
        <SheetHeader className="px-4 pt-5 pb-3 pr-12">
          <SheetTitle className="text-lg font-semibold">{t.calls.title}</SheetTitle>
          <SheetDescription>{t.calls.description}</SheetDescription>
        </SheetHeader>
        <ul className="flex flex-col gap-2 px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))]">
          {SERVICE_CALL_REASONS.map((reason) => {
            const isOpen = openCalls.includes(reason);
            const state = callState[reason];
            return (
              <li key={reason}>
                {isOpen ? (
                  <p
                    role="status"
                    className="flex min-h-12 items-center gap-2 rounded-md border border-border bg-success-tint px-3 text-sm text-success"
                  >
                    <CheckIcon strokeWidth={1.5} className="size-4 shrink-0" />
                    <span>
                      {t.calls[reason]} · {t.calls.sent}
                    </span>
                  </p>
                ) : (
                  <Button
                    variant="outline"
                    className="h-12 w-full justify-start text-base"
                    disabled={state === "sending"}
                    onClick={() => onCall(reason)}
                  >
                    {t.calls[reason]}
                  </Button>
                )}
                {state === "error" && (
                  <p role="alert" className="pt-1 text-sm text-destructive">
                    {t.calls.error}
                  </p>
                )}
              </li>
            );
          })}
        </ul>
      </SheetContent>
    </Sheet>
  );
}
