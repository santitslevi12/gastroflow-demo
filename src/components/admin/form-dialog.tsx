"use client";

import type { ReactNode } from "react";
import { InlineError } from "@/components/admin/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin.common;

/** Modal form used by every admin editor: title, fields, inline error, Mégse / Mentés. */
export function FormDialog({
  open,
  title,
  description,
  busy,
  error,
  submitLabel = t.save,
  onCancel,
  onSubmit,
  children,
  wide,
}: {
  open: boolean;
  title: string;
  description?: string;
  busy: boolean;
  error: string | null;
  submitLabel?: string;
  onCancel: () => void;
  onSubmit: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent
        className={
          wide
            ? "surface-staff max-h-[92vh] gap-4 overflow-y-auto bg-surface p-5 sm:max-w-2xl"
            : "surface-staff max-h-[92vh] gap-4 overflow-y-auto bg-surface p-5 sm:max-w-md"
        }
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : null}
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (!busy) onSubmit();
          }}
        >
          {children}
          <InlineError message={error} />
          <DialogFooter>
            <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={onCancel}>
              {t.cancel}
            </Button>
            <Button type="submit" className="h-10" disabled={busy}>
              {busy ? t.saving : submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
