"use client";

import { Pencil, Plus, Printer, RefreshCw, Trash2 } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { cn } from "cn";
import {
  CheckboxRow,
  ConfirmDialog,
  Field,
  NumberInput,
  TextInput,
  parseIntText,
  useAdminMutation,
} from "@/components/admin/form";
import { FormDialog } from "@/components/admin/form-dialog";
import { TableQrButton } from "@/components/admin/table-qr";
import { Button } from "@/components/ui/button";
import { deactivateTableAction, regenerateQrAction, saveTableAction } from "@/lib/actions/admin";
import { guestTableUrl } from "@/lib/admin/qr-card";
import { tableLabel } from "@/lib/admin/table-label";
import type { AdminResult, AdminSaveResult, AdminTable } from "@/lib/admin/types";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;

type Dialog =
  | { kind: "create" }
  | { kind: "edit"; table: AdminTable }
  | { kind: "deactivate"; table: AdminTable }
  | { kind: "regenerate"; table: AdminTable }
  | null;


function nextFreeNumber(tables: AdminTable[]): number {
  const used = new Set(tables.map((table) => table.number));
  let number = 1;
  while (used.has(number)) number++;
  return number;
}

function TableDialogs({
  slug,
  dialog,
  tables,
  onClose,
}: {
  slug: string;
  dialog: Exclude<Dialog, null>;
  tables: AdminTable[];
  onClose: () => void;
}) {
  const table = dialog.kind === "create" ? null : dialog.table;
  const [number, setNumber] = useState(String(table?.number ?? nextFreeNumber(tables)));
  const [label, setLabel] = useState(table?.label ?? "");
  const [zone, setZone] = useState(table?.zone ?? "");
  const [capacity, setCapacity] = useState(String(table?.capacity ?? 4));
  const [isActive, setIsActive] = useState(table?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();

  async function submit(action: () => Promise<AdminResult | AdminSaveResult>, success?: string) {
    setBusy(true);
    const ok = await run(action, { success });
    setBusy(false);
    if (ok) onClose();
  }

  if (dialog.kind === "deactivate") {
    return (
      <ConfirmDialog
        open
        title={t.tables.deactivate}
        description={t.tables.deactivateConfirm(tableLabel(dialog.table))}
        confirmLabel={t.common.deactivate}
        busy={busy}
        onCancel={onClose}
        onConfirm={() => submit(() => deactivateTableAction(slug, { id: dialog.table.id }))}
      />
    );
  }

  if (dialog.kind === "regenerate") {
    return (
      <ConfirmDialog
        open
        title={t.tables.regenerateTitle(tableLabel(dialog.table))}
        description={t.tables.regenerateConfirm}
        confirmLabel={t.tables.regenerate}
        busy={busy}
        onCancel={onClose}
        onConfirm={() => submit(() => regenerateQrAction(slug, { id: dialog.table.id }), t.tables.regenerated)}
      />
    );
  }

  return (
    <FormDialog
      open
      title={table ? t.tables.edit : t.tables.new}
      busy={busy}
      error={error}
      onCancel={onClose}
      onSubmit={() =>
        submit(() =>
          saveTableAction(slug, {
            ...(table ? { id: table.id } : {}),
            number: parseIntText(number) ?? 0,
            label,
            zone,
            capacity: parseIntText(capacity) ?? 0,
            isActive,
          }),
        )
      }
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label={t.tables.number}>{(id) => <NumberInput id={id} value={number} onChange={setNumber} required />}</Field>
        <Field label={t.tables.capacity}>{(id) => <NumberInput id={id} value={capacity} onChange={setCapacity} required />}</Field>
      </div>
      <Field label={t.tables.label} hint={t.tables.labelHint}>
        {(id, hintId) => <TextInput id={id} aria-describedby={hintId} value={label} onChange={setLabel} maxLength={40} />}
      </Field>
      <Field label={t.tables.zone}>{(id) => <TextInput id={id} value={zone} onChange={setZone} maxLength={40} />}</Field>
      <CheckboxRow checked={isActive} onChange={setIsActive} label={t.common.active} />
    </FormDialog>
  );
}

export function TablesEditor({
  slug,
  tables,
  appUrl,
  restaurantName,
}: {
  slug: string;
  tables: AdminTable[];
  appUrl: string;
  restaurantName: string;
}) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const open = (next: Exclude<Dialog, null>) => {
    setDialogKey((key) => key + 1);
    setDialog(next);
  };

  return (
    <>
      <div className="flex flex-wrap gap-2">
        <Button className="h-10" onClick={() => open({ kind: "create" })}>
          <Plus strokeWidth={1.5} aria-hidden />
          {t.tables.add}
        </Button>
        <Button variant="outline" className="h-10" asChild>
          <Link href={`/r/${slug}/admin/tables/print`}>
            <Printer strokeWidth={1.5} aria-hidden />
            {t.tables.printCards}
          </Link>
        </Button>
      </div>

      {tables.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.tables.empty}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {tables.map((table) => (
            <li
              key={table.id}
              className={cn("flex flex-wrap items-center gap-3 p-3", !table.isActive && "text-muted-foreground")}
            >
              <span className="w-12 font-mono text-lg tabular-nums">{table.number}</span>
              <div className="min-w-40 flex-1">
                <p className="font-medium">{tableLabel(table)}</p>
                <p className="text-sm text-muted-foreground">
                  {[table.zone, t.tables.capacityValue(table.capacity), table.isActive ? null : t.common.inactive]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              {table.hasLiveSession ? (
                <span className="rounded-md border border-success bg-success-tint px-2 py-0.5 text-xs font-medium text-success">
                  {t.tables.live}
                </span>
              ) : null}
              <div className="flex flex-wrap gap-1.5">
                <Button variant="outline" className="h-9" onClick={() => open({ kind: "edit", table })}>
                  <Pencil strokeWidth={1.5} aria-hidden />
                  {t.common.edit}
                </Button>
                {table.isActive ? (
                  <>
                    <TableQrButton
                      url={guestTableUrl(appUrl, slug, table.qrToken)}
                      tableLabel={tableLabel(table)}
                      restaurantName={restaurantName}
                    />
                    <Button variant="outline" className="h-9" onClick={() => open({ kind: "regenerate", table })}>
                      <RefreshCw strokeWidth={1.5} aria-hidden />
                      {t.tables.regenerate}
                    </Button>
                    <Button
                      variant="outline"
                      className="h-9"
                      disabled={table.hasLiveSession}
                      onClick={() => open({ kind: "deactivate", table })}
                    >
                      <Trash2 strokeWidth={1.5} aria-hidden />
                      {t.common.deactivate}
                    </Button>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog ? (
        <TableDialogs key={dialogKey} slug={slug} dialog={dialog} tables={tables} onClose={() => setDialog(null)} />
      ) : null}
    </>
  );
}
