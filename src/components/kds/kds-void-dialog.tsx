"use client";

import { cn } from "cn";
import { Minus, Plus } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hu } from "@/lib/i18n/hu";
import { VOID_REASONS, type KdsItem, type VoidReason } from "@/lib/kds/types";

/**
 * "Sztornó" (CLAUDE.md §5.5): quantity selector + required reason. The server
 * re-checks the quantity against what is already paid. Rendered with a fresh
 * `key` per opening, so its state starts clean.
 */
export function KdsVoidDialog({
  items,
  initialItemId,
  onSubmit,
  onClose,
}: {
  items: KdsItem[];
  initialItemId: string;
  onSubmit: (item: KdsItem, quantity: number, reason: VoidReason) => Promise<string | null>;
  onClose: () => void;
}) {
  const [itemId, setItemId] = useState(initialItemId);
  const [quantity, setQuantity] = useState(1);
  const [reason, setReason] = useState<VoidReason | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const item = items.find((candidate) => candidate.id === itemId) ?? items[0];
  const max = item?.activeQty ?? 1;
  const qty = Math.min(quantity, max);

  async function submit() {
    if (!item) return;
    if (!reason) {
      setError(hu.kds.voidDialog.reasonRequired);
      return;
    }
    setSubmitting(true);
    setError(null);
    const message = await onSubmit(item, qty, reason);
    setSubmitting(false);
    if (message) setError(message);
  }

  return (
    <Dialog open onOpenChange={(open) => (!open && !submitting ? onClose() : undefined)}>
      <DialogContent className="surface-kds gap-5 p-5 sm:max-w-lg" showCloseButton={false}>
        <DialogHeader>
          <DialogTitle className="text-xl">{hu.kds.voidDialog.title}</DialogTitle>
          <DialogDescription className="text-base">
            {item ? hu.kds.voidDialog.description(`${item.tableLabel} ${hu.kds.ticketNo(item.ticketNo)} · ${item.nameHu}`) : null}
          </DialogDescription>
        </DialogHeader>

        {items.length > 1 ? (
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-2 text-base font-medium">{hu.kds.voidDialog.chooseItem}</legend>
            {items.map((candidate) => (
              <label
                key={candidate.id}
                className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-md border px-3 text-base has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                  candidate.id === item?.id ? "border-primary bg-muted" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="void-item"
                  className="sr-only"
                  checked={candidate.id === item?.id}
                  onChange={() => {
                    setItemId(candidate.id);
                    setQuantity(1);
                  }}
                />
                <span className="font-mono tabular-nums">{candidate.activeQty}</span> × {candidate.nameHu}
              </label>
            ))}
          </fieldset>
        ) : null}

        <div className="flex flex-col gap-2">
          <span id="void-qty-label" className="text-base font-medium">
            {hu.kds.voidDialog.quantity}
          </span>
          <div className="flex items-center gap-3" role="group" aria-labelledby="void-qty-label">
            <Button
              variant="outline"
              className="size-12"
              aria-label={hu.kds.voidDialog.decrease}
              disabled={qty <= 1 || submitting}
              onClick={() => setQuantity(Math.max(1, qty - 1))}
            >
              <Minus strokeWidth={1.5} className="size-5" aria-hidden />
            </Button>
            <output aria-live="polite" className="min-w-16 text-center font-mono text-2xl font-semibold tabular-nums">
              {qty} / {max}
            </output>
            <Button
              variant="outline"
              className="size-12"
              aria-label={hu.kds.voidDialog.increase}
              disabled={qty >= max || submitting}
              onClick={() => setQuantity(Math.min(max, qty + 1))}
            >
              <Plus strokeWidth={1.5} className="size-5" aria-hidden />
            </Button>
          </div>
        </div>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-base font-medium">{hu.kds.voidDialog.reason}</legend>
          <div className="grid grid-cols-2 gap-2">
            {VOID_REASONS.map((code) => (
              <label
                key={code}
                className={cn(
                  "flex min-h-14 cursor-pointer items-center justify-center rounded-md border px-3 text-center text-base font-medium has-focus-visible:ring-3 has-focus-visible:ring-ring/50",
                  reason === code ? "border-primary bg-primary text-primary-foreground" : "border-border",
                )}
              >
                <input
                  type="radio"
                  name="void-reason"
                  className="sr-only"
                  checked={reason === code}
                  onChange={() => {
                    setReason(code);
                    setError(null);
                  }}
                />
                {hu.kds.voidDialog.reasons[code]}
              </label>
            ))}
          </div>
        </fieldset>

        {error ? (
          <p role="alert" className="rounded-md bg-danger-tint px-3 py-2 text-base text-foreground">
            {error}
          </p>
        ) : null}

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-14 text-base" disabled={submitting} onClick={onClose}>
            {hu.kds.voidDialog.cancel}
          </Button>
          <Button
            variant="destructive"
            className="h-14 text-base font-semibold"
            disabled={submitting || !reason || !item}
            onClick={() => void submit()}
          >
            {submitting ? hu.kds.voidDialog.submitting : hu.kds.voidDialog.submit}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
