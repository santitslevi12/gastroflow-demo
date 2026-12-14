"use client";

import { Delete } from "lucide-react";
import { startTransition, useActionState, useEffect, useState, type ComponentProps } from "react";
import { cn } from "cn";
import type { StaffLoginState } from "@/lib/actions/staff-auth";
import { hu } from "@/lib/i18n/hu";

const PIN_LENGTH = 4;
const DIGIT_ROWS = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
] as const;

type LoginAction = (previous: StaffLoginState, formData: FormData) => Promise<StaffLoginState>;

const initialState: StaffLoginState = { status: "idle" };

/**
 * Staff PIN pad (CLAUDE.md §3.4): 4 dots, 0–9, backspace, mono digits,
 * keys ≥ 56 px. Submits automatically on the 4th digit. Keyboard digits and
 * Backspace work too.
 */
export function PinPad({ action }: { action: LoginAction }) {
  const [state, formAction, pending] = useActionState(action, initialState);
  const attempt = state.status === "error" ? state.attempt : 0;

  return (
    <div className="flex w-full flex-col items-center gap-6">
      {/* Remounting per attempt clears the entered digits after an error. */}
      <PinEntry key={attempt} pending={pending} onComplete={(pin) => submitPin(formAction, pin)} />
      <p role="alert" className="min-h-6 text-center text-sm font-medium text-danger">
        {state.status === "error" ? state.message : ""}
      </p>
    </div>
  );
}

function submitPin(formAction: (formData: FormData) => void, pin: string) {
  const formData = new FormData();
  formData.set("pin", pin);
  startTransition(() => formAction(formData));
}

function PinEntry({ pending, onComplete }: { pending: boolean; onComplete: (pin: string) => void }) {
  const [pin, setPin] = useState("");

  function press(digit: string) {
    if (pending || pin.length >= PIN_LENGTH) return;
    const next = pin + digit;
    setPin(next);
    if (next.length === PIN_LENGTH) onComplete(next);
  }

  function backspace() {
    if (!pending) setPin((current) => current.slice(0, -1));
  }

  function clear() {
    if (!pending) setPin("");
  }

  // Physical keyboard support (desktop / tablets with keyboards).
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (/^[0-9]$/.test(event.key)) {
        event.preventDefault();
        press(event.key);
      } else if (event.key === "Backspace") {
        event.preventDefault();
        backspace();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  return (
    <div className="flex w-full flex-col items-center gap-8">
      <div className="flex flex-col items-center gap-3">
        <span className="text-sm font-medium text-muted-foreground" id="pin-label">
          {hu.staffLogin.pinLabel}
        </span>
        <div className="flex gap-4" role="img" aria-labelledby="pin-label" aria-describedby="pin-progress">
          {Array.from({ length: PIN_LENGTH }, (_, index) => (
            <span
              key={index}
              className={cn(
                "size-4 rounded-full border-2 border-foreground transition-colors",
                index < pin.length ? "bg-foreground" : "bg-transparent",
              )}
            />
          ))}
        </div>
        <span id="pin-progress" className="sr-only" aria-live="polite">
          {pending ? hu.staffLogin.submitting : hu.staffLogin.digitsEntered(pin.length)}
        </span>
      </div>

      <div className="grid w-full max-w-72 grid-cols-3 gap-3" aria-busy={pending}>
        {DIGIT_ROWS.flat().map((digit) => (
          <PadKey key={digit} onClick={() => press(digit)} disabled={pending}>
            {digit}
          </PadKey>
        ))}
        <PadKey onClick={clear} disabled={pending} className="font-sans text-base">
          {hu.staffLogin.clear}
        </PadKey>
        <PadKey onClick={() => press("0")} disabled={pending}>
          0
        </PadKey>
        <PadKey onClick={backspace} disabled={pending} aria-label={hu.staffLogin.backspace}>
          <Delete className="size-6" strokeWidth={1.5} aria-hidden />
        </PadKey>
      </div>
    </div>
  );
}

function PadKey({ className, ...props }: ComponentProps<"button">) {
  return (
    <button
      type="button"
      className={cn(
        "flex h-16 min-h-14 items-center justify-center rounded-md border border-border bg-surface font-mono text-2xl font-medium tabular-nums text-foreground",
        "transition-colors outline-none select-none hover:bg-muted active:bg-muted",
        "focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50",
        className,
      )}
      {...props}
    />
  );
}
