"use client";

import { useRouter } from "next/navigation";
import { useCallback, useId, useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { AdminActionCode, AdminResult, AdminSaveResult } from "@/lib/admin/types";
import { ALLERGEN_CODES, allergenLabels, type AllergenCode } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;

export function adminErrorMessage(code: AdminActionCode): string {
  return t.errors[code] ?? t.errors.unexpected;
}

/**
 * Runs an admin Server Action: shows the Hungarian error in a toast (and
 * returns it for inline display), refreshes the server data on success.
 */
export function useAdminMutation() {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    async (
      action: () => Promise<AdminResult | AdminSaveResult>,
      options: { success?: string; onSuccess?: (result: { ok: true; id?: string }) => void } = {},
    ): Promise<boolean> => {
      setError(null);
      let result: AdminResult | AdminSaveResult;
      try {
        result = await action();
      } catch {
        setError(t.errors.unexpected);
        toast.error(t.errors.unexpected);
        return false;
      }
      if (!result.ok) {
        const message = adminErrorMessage(result.code);
        setError(message);
        toast.error(message);
        return false;
      }
      if (options.success) toast.success(options.success);
      options.onSuccess?.(result);
      startTransition(() => router.refresh());
      return true;
    },
    [router],
  );

  return { run, refreshing: pending, error, clearError: () => setError(null) };
}

const controlClass =
  "h-10 w-full min-w-0 rounded-md border border-input bg-surface px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50 aria-invalid:border-destructive";

export function Field({
  label,
  hint,
  children,
  className,
}: {
  label: string;
  hint?: string;
  children: (id: string, hintId: string | undefined) => ReactNode;
  className?: string;
}) {
  const id = useId();
  const hintId = hint ? `${id}-hint` : undefined;
  return (
    <div className={cn("grid gap-1.5", className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children(id, hintId)}
      {hint ? (
        <p id={hintId} className="text-xs text-muted-foreground">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function TextInput({
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<"input">, "value" | "onChange"> & { value: string; onChange: (value: string) => void }) {
  return (
    <input {...props} value={value} onChange={(event) => onChange(event.target.value)} className={cn(controlClass, props.className)} />
  );
}

export function TextArea({
  value,
  onChange,
  ...props
}: Omit<React.ComponentProps<"textarea">, "value" | "onChange"> & { value: string; onChange: (value: string) => void }) {
  return (
    <textarea
      {...props}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      className={cn(controlClass, "h-auto min-h-20 py-2", props.className)}
    />
  );
}

/** Integer input kept as text while typing; parent parses on submit. */
export function NumberInput(props: Omit<React.ComponentProps<"input">, "value" | "onChange"> & { value: string; onChange: (value: string) => void }) {
  return <TextInput inputMode="numeric" {...props} className={cn("tabular-nums", props.className)} />;
}

export function NativeSelect<T extends string>({
  id,
  value,
  options,
  onChange,
  disabled,
  describedBy,
}: {
  id: string;
  value: T;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  disabled?: boolean;
  describedBy?: string;
}) {
  return (
    <select
      id={id}
      value={value}
      disabled={disabled}
      aria-describedby={describedBy}
      onChange={(event) => onChange(event.target.value as T)}
      className={controlClass}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

export function CheckboxRow({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-primary"
      />
      {label}
    </label>
  );
}

/** EU-14 multi-select as toggle chips. */
export function AllergenPicker({
  value,
  onChange,
  legend,
}: {
  value: readonly AllergenCode[];
  onChange: (value: AllergenCode[]) => void;
  legend: string;
}) {
  const selected = new Set(value);
  return (
    <fieldset className="grid gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{legend}</legend>
      <div className="flex flex-wrap gap-1.5">
        {ALLERGEN_CODES.map((code) => {
          const on = selected.has(code);
          return (
            <label
              key={code}
              className={cn(
                "flex min-h-9 cursor-pointer items-center rounded-md border px-2.5 text-sm has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                on ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted",
              )}
            >
              <input
                type="checkbox"
                className="sr-only"
                checked={on}
                onChange={() => onChange(on ? value.filter((item) => item !== code) : [...value, code])}
              />
              {allergenLabels.hu[code]}
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

export function InlineError({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p role="alert" className="rounded-md border border-danger bg-danger-tint px-3 py-2 text-sm text-danger">
      {message}
    </p>
  );
}

/** Confirmation dialog for destructive or irreversible admin actions. */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busy,
  onCancel,
  onConfirm,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="outline" className="h-10" disabled={busy} onClick={onCancel}>
            {t.common.cancel}
          </Button>
          <Button variant="destructive" className="h-10" disabled={busy} onClick={onConfirm}>
            {confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Parses an integer typed as text; null when it is not a whole number. */
export function parseIntText(value: string): number | null {
  const trimmed = value.trim();
  if (!/^-?[0-9]{1,9}$/.test(trimmed)) return null;
  return Number(trimmed);
}

export function StatusBadge({ active }: { active: boolean }) {
  return active ? null : (
    <span className="rounded-md border border-border bg-muted px-2 py-0.5 text-xs text-muted-foreground">
      {t.common.inactive}
    </span>
  );
}
