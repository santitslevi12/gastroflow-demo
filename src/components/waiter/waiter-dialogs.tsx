"use client";

import { QrCode, UserRound } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { hu } from "@/lib/i18n/hu";
import { freeTables } from "@/lib/waiter/board";
import { REJECT_REASONS, type RejectReason, type WaiterTable, type WaiterWorkspace } from "@/lib/waiter/types";

const t = hu.waiter;

/** Amber reminder about the portable QR board (CLAUDE.md §3.5). */
function QrBoardReminder({ text }: { text: string }) {
  return (
    <p className="flex items-center gap-2 rounded-md border border-warning bg-warning-tint px-3 py-2 text-sm font-medium text-warning">
      <QrCode strokeWidth={1.5} className="size-4 shrink-0" aria-hidden />
      {text}
    </p>
  );
}

function closeHandler(busy: boolean, onCancel: () => void) {
  return (open: boolean) => {
    if (!open && !busy) onCancel();
  };
}

/** "Asztal nyitása": the greeting flow — who takes the order? */
export function OpenTableDialog({
  table,
  busy,
  onCancel,
  onChoose,
}: {
  table: WaiterTable;
  busy: boolean;
  onCancel: () => void;
  onChoose: (qrOrderingEnabled: boolean) => void;
}) {
  return (
    <Dialog open onOpenChange={closeHandler(busy, onCancel)}>
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.openDialog.title(table.label)}</DialogTitle>
          <DialogDescription>{t.openDialog.question}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-2">
          {(
            [
              { qr: false, icon: UserRound, label: t.openDialog.waiterTakes, hint: t.openDialog.waiterTakesHint },
              { qr: true, icon: QrCode, label: t.openDialog.qrBoard, hint: t.openDialog.qrBoardHint },
            ] as const
          ).map(({ qr, icon: Icon, label, hint }) => (
            <button
              key={label}
              type="button"
              disabled={busy}
              onClick={() => onChoose(qr)}
              className="flex min-h-20 items-center gap-3 rounded-md border border-border p-4 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
            >
              <Icon strokeWidth={1.5} className="size-6 shrink-0" aria-hidden />
              <span>
                <span className="block text-base font-semibold">{label}</span>
                <span className="block text-sm text-muted-foreground">{hint}</span>
              </span>
            </button>
          ))}
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onCancel}>
            {t.openDialog.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RejectOrderDialog({
  ticketNo,
  busy,
  onCancel,
  onSubmit,
}: {
  ticketNo: number;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (reason: RejectReason) => void;
}) {
  const [reason, setReason] = useState<RejectReason | null>(null);
  return (
    <Dialog open onOpenChange={closeHandler(busy, onCancel)}>
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.reject.title(ticketNo)}</DialogTitle>
          <DialogDescription>{t.reject.description}</DialogDescription>
        </DialogHeader>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-2 text-sm font-medium">{t.reject.reason}</legend>
          {REJECT_REASONS.map((code) => (
            <label
              key={code}
              className={cn(
                "flex min-h-11 cursor-pointer items-center rounded-md border px-3 text-sm has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50",
                reason === code ? "border-primary bg-primary text-primary-foreground" : "border-border hover:bg-muted",
              )}
            >
              <input
                type="radio"
                name="reject-reason"
                value={code}
                checked={reason === code}
                onChange={() => setReason(code)}
                className="sr-only"
              />
              {t.reject.reasons[code]}
            </label>
          ))}
        </fieldset>
        <DialogFooter>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onCancel}>
            {t.reject.cancel}
          </Button>
          <Button
            variant="destructive"
            className="h-11"
            disabled={busy || reason === null}
            onClick={() => reason && onSubmit(reason)}
          >
            {t.reject.submit}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function TransferDialog({
  workspace,
  tables,
  busy,
  onCancel,
  onChoose,
}: {
  workspace: WaiterWorkspace;
  tables: WaiterTable[];
  busy: boolean;
  onCancel: () => void;
  onChoose: (table: WaiterTable) => void;
}) {
  const free = freeTables(tables, workspace.tableId);
  return (
    <Dialog open onOpenChange={closeHandler(busy, onCancel)}>
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.transfer.title(workspace.tableLabel)}</DialogTitle>
          <DialogDescription>{t.transfer.description}</DialogDescription>
        </DialogHeader>
        {workspace.qrOrderingEnabled && <QrBoardReminder text={t.transfer.qrDialogReminder} />}
        {free.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t.transfer.none}</p>
        ) : (
          <ul className="grid max-h-[50dvh] grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3">
            {free.map((table) => (
              <li key={table.id}>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => onChoose(table)}
                  className="flex min-h-14 w-full flex-col items-start justify-center rounded-md border border-border px-3 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                >
                  <span className="font-medium">{table.label}</span>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {[table.zone, t.grid.capacity(table.capacity)].filter(Boolean).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <DialogFooter>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onCancel}>
            {t.transfer.cancel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function CloseTableDialog({
  workspace,
  busy,
  onCancel,
  onConfirm,
}: {
  workspace: WaiterWorkspace;
  busy: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  return (
    <Dialog open onOpenChange={closeHandler(busy, onCancel)}>
      <DialogContent className="surface-staff gap-4 bg-surface p-5 sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t.closeDialog.title(workspace.tableLabel)}</DialogTitle>
          <DialogDescription>{t.closeDialog.description}</DialogDescription>
        </DialogHeader>
        {workspace.qrOrderingEnabled && <QrBoardReminder text={t.closeDialog.qrReminder} />}
        <DialogFooter>
          <Button variant="outline" className="h-11" disabled={busy} onClick={onCancel}>
            {t.closeDialog.cancel}
          </Button>
          <Button className="h-11" disabled={busy} onClick={onConfirm}>
            {t.closeDialog.confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
