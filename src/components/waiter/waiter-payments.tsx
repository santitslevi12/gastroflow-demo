"use client";

import { FileText } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import { REFUND_REASONS, type RefundReason, type WorkspacePayment } from "@/lib/waiter/types";

const t = hu.waiter;

const timeFormatter = new Intl.DateTimeFormat("hu-HU", {
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Budapest",
});

export function handoverHref(slug: string, paymentId: string): string {
  return `/r/${slug}/staff/waiter/payments/${paymentId}`;
}

/** "Fizetések": the session's payments with handover link and refund action. */
export function PaymentsList({
  slug,
  payments,
  busy,
  onRefund,
}: {
  slug: string;
  payments: WorkspacePayment[];
  busy: boolean;
  onRefund: (payment: WorkspacePayment) => void;
}) {
  if (payments.length === 0) return null;
  return (
    <section aria-labelledby="payments-title" className="border-b border-border">
      <h3 id="payments-title" className="px-4 pt-3 pb-1 text-xs font-semibold text-muted-foreground uppercase">
        {t.payments.title}
      </h3>
      <ul>
        {payments.map((payment) => {
          const refunded = payment.status === "refunded";
          return (
            <li key={payment.id} className="flex items-center gap-2 px-4 py-2">
              <div className="min-w-0 flex-1">
                <p className={cn("text-sm font-medium tabular-nums", refunded && "text-muted-foreground line-through")}>
                  {formatHuf(payment.totalHuf)}
                </p>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {timeFormatter.format(new Date(payment.createdAt))} · {t.methods[payment.method]}
                  {refunded && payment.refundReason && (
                    <>
                      {" "}
                      · {t.payments.refunded}: {t.payments.reasons[payment.refundReason]}
                    </>
                  )}
                </p>
              </div>
              <Button asChild variant="outline" className="h-11 px-3">
                <Link href={handoverHref(slug, payment.id)} prefetch={false} target="_blank" rel="noopener">
                  <FileText strokeWidth={1.5} aria-hidden />
                  {t.payments.handover}
                </Link>
              </Button>
              {!refunded && (
                <Button variant="outline" className="h-11 px-3" disabled={busy} onClick={() => onRefund(payment)}>
                  {t.payments.refund}
                </Button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

export function RefundDialog({
  payment,
  busy,
  onCancel,
  onSubmit,
}: {
  payment: WorkspacePayment;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (reason: RefundReason) => void;
}) {
  const [reason, setReason] = useState<RefundReason | null>(null);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md" closeLabel={t.payments.cancel}>
        <DialogHeader>
          <DialogTitle>{t.payments.refundTitle(formatHuf(payment.totalHuf))}</DialogTitle>
          <DialogDescription>{t.payments.refundDescription}</DialogDescription>
        </DialogHeader>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-2 text-sm font-medium">{t.payments.reason}</legend>
          {REFUND_REASONS.map((code) => (
            <label
              key={code}
              className={cn(
                "flex min-h-11 cursor-pointer items-center rounded-md border px-3 text-sm has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                reason === code ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted",
              )}
            >
              <input
                type="radio"
                name="refund-reason"
                value={code}
                checked={reason === code}
                onChange={() => setReason(code)}
                className="sr-only"
              />
              {t.payments.reasons[code]}
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onCancel}>
            {t.payments.cancel}
          </Button>
          <Button variant="destructive" className="h-11" disabled={busy || reason === null} onClick={() => reason && onSubmit(reason)}>
            {t.payments.refundSubmit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
