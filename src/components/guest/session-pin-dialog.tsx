"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PinActionResult } from "@/lib/actions/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";

/** pin_required mode: the guest enters the table-session PIN once (rate limited server-side). */
export function SessionPinDialog({
  open,
  onOpenChange,
  t,
  onSubmit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  t: GuestDictionary;
  onSubmit: (pin: string) => Promise<PinActionResult>;
}) {
  const [pin, setPin] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError(null);
    try {
      const result = await onSubmit(pin);
      if (result.ok) {
        setPin("");
        return;
      }
      setPin("");
      if (result.reason === "rate_limited") setError(t.pin.rateLimited(result.retryAfterMinutes));
      else if (result.reason === "invalid_pin") setError(t.pin.invalid);
      else if (result.reason === "unavailable" || result.reason === "not_found") setError(t.pin.unavailable);
      else setError(t.pin.unexpected);
    } catch {
      setError(t.pin.unexpected);
    } finally {
      setPending(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent closeLabel={t.close} className="surface-guest bg-surface">
        <DialogHeader>
          <DialogTitle className="text-lg">{t.pin.title}</DialogTitle>
          <DialogDescription>{t.pin.description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="flex flex-col gap-3">
          <Label htmlFor="guest-session-pin">{t.pin.label}</Label>
          <Input
            id="guest-session-pin"
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 6))}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={6}
            aria-invalid={error !== null}
            aria-describedby={error ? "guest-session-pin-error" : undefined}
            className="h-11 font-mono text-lg tracking-widest tabular-nums"
          />
          {error && (
            <p id="guest-session-pin-error" role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <Button type="submit" className="h-11 w-full hover:bg-primary-hover" disabled={pending || pin.length < 4}>
            {pending ? t.pin.submitting : t.pin.submit}
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
