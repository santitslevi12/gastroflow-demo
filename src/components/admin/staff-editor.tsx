"use client";

import { KeyRound, Pencil, Plus, UserCheck, UserX } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { ConfirmDialog, Field, NativeSelect, TextInput, useAdminMutation } from "@/components/admin/form";
import { FormDialog } from "@/components/admin/form-dialog";
import { Button } from "@/components/ui/button";
import {
  createStaffAction,
  deactivateStaffAction,
  reactivateStaffAction,
  resetStaffPinAction,
  updateStaffAction,
} from "@/lib/actions/admin";
import type { AdminResult, AdminRole, AdminSaveResult, AdminStaffMember } from "@/lib/admin/types";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;
const ROLES = ["admin", "waiter", "kitchen", "bar"] as const;
const roleOptions = ROLES.map((role) => ({ value: role, label: hu.roles[role] }));

type Dialog =
  | { kind: "create" }
  | { kind: "edit"; member: AdminStaffMember }
  | { kind: "pin"; member: AdminStaffMember }
  | { kind: "reactivate"; member: AdminStaffMember }
  | { kind: "deactivate"; member: AdminStaffMember }
  | null;

function PinInput({ id, value, onChange, hintId }: { id: string; value: string; onChange: (v: string) => void; hintId?: string }) {
  return (
    <TextInput
      id={id}
      aria-describedby={hintId}
      value={value}
      onChange={(next) => onChange(next.replace(/\D/g, "").slice(0, 4))}
      inputMode="numeric"
      autoComplete="off"
      pattern="[0-9]{4}"
      className="w-32 font-mono tracking-[0.3em]"
      required
    />
  );
}

function StaffDialogs({ slug, dialog, onClose }: { slug: string; dialog: Exclude<Dialog, null>; onClose: () => void }) {
  const member = dialog.kind === "create" ? null : dialog.member;
  const [name, setName] = useState(member?.name ?? "");
  const [role, setRole] = useState<AdminRole>(member?.role ?? "waiter");
  const [pin, setPin] = useState("");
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
        title={t.staff.deactivateTitle(dialog.member.name)}
        description={t.staff.deactivateConfirm}
        confirmLabel={t.staff.deactivate}
        busy={busy}
        onCancel={onClose}
        onConfirm={() => submit(() => deactivateStaffAction(slug, { id: dialog.member.id }))}
      />
    );
  }

  if (dialog.kind === "pin" || dialog.kind === "reactivate") {
    const reactivate = dialog.kind === "reactivate";
    return (
      <FormDialog
        open
        title={reactivate ? t.staff.reactivateTitle(dialog.member.name) : t.staff.resetPinTitle(dialog.member.name)}
        description={reactivate ? t.staff.reactivateHint : undefined}
        busy={busy}
        error={error}
        onCancel={onClose}
        onSubmit={() =>
          submit(
            () =>
              (reactivate
                ? reactivateStaffAction(slug, { id: dialog.member.id, pin })
                : resetStaffPinAction(slug, { id: dialog.member.id, pin })),
            reactivate ? undefined : t.staff.pinChanged,
          )
        }
      >
        <Field label={t.staff.newPin} hint={t.staff.pinHint}>
          {(id, hintId) => <PinInput id={id} hintId={hintId} value={pin} onChange={setPin} />}
        </Field>
      </FormDialog>
    );
  }

  const creating = dialog.kind === "create";
  return (
    <FormDialog
      open
      title={creating ? t.staff.new : t.staff.edit}
      busy={busy}
      error={error}
      onCancel={onClose}
      onSubmit={() =>
        submit(
          () =>
            (creating
              ? createStaffAction(slug, { name, role, pin })
              : updateStaffAction(slug, { id: dialog.member.id, name, role })),
        )
      }
    >
      <Field label={t.staff.name}>{(id) => <TextInput id={id} value={name} onChange={setName} maxLength={60} required />}</Field>
      <Field label={t.staff.role}>
        {(id) => (
          <NativeSelect id={id} value={role} onChange={setRole} options={roleOptions} disabled={!creating && dialog.member.isSelf} />
        )}
      </Field>
      {creating ? (
        <Field label={t.staff.pin} hint={t.staff.pinHint}>
          {(id, hintId) => <PinInput id={id} hintId={hintId} value={pin} onChange={setPin} />}
        </Field>
      ) : null}
    </FormDialog>
  );
}

export function StaffEditor({ slug, staff }: { slug: string; staff: AdminStaffMember[] }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const open = (next: Exclude<Dialog, null>) => {
    setDialogKey((key) => key + 1);
    setDialog(next);
  };

  return (
    <>
      <div>
        <Button className="h-10" onClick={() => open({ kind: "create" })}>
          <Plus strokeWidth={1.5} aria-hidden />
          {t.staff.add}
        </Button>
      </div>

      {staff.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t.staff.empty}</p>
      ) : (
        <ul className="divide-y divide-border rounded-lg border border-border bg-surface">
          {staff.map((member) => (
            <li key={member.id} className={cn("flex flex-wrap items-center gap-3 p-3", !member.isActive && "text-muted-foreground")}>
              <div className="min-w-40 flex-1">
                <p className="font-medium">
                  {member.name}
                  {member.isSelf ? <span className="ml-2 text-xs font-normal text-muted-foreground">({t.staff.you})</span> : null}
                </p>
                <p className="text-sm text-muted-foreground">
                  {hu.roles[member.role]}
                  {member.isActive ? null : ` · ${t.common.inactive}`}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {member.isActive ? (
                  <>
                    <Button variant="outline" className="h-9" onClick={() => open({ kind: "edit", member })}>
                      <Pencil strokeWidth={1.5} aria-hidden />
                      {t.common.edit}
                    </Button>
                    <Button variant="outline" className="h-9" onClick={() => open({ kind: "pin", member })}>
                      <KeyRound strokeWidth={1.5} aria-hidden />
                      {t.staff.resetPin}
                    </Button>
                    {member.isSelf ? null : (
                      <Button variant="outline" className="h-9" onClick={() => open({ kind: "deactivate", member })}>
                        <UserX strokeWidth={1.5} aria-hidden />
                        {t.staff.deactivate}
                      </Button>
                    )}
                  </>
                ) : (
                  <Button variant="outline" className="h-9" onClick={() => open({ kind: "reactivate", member })}>
                    <UserCheck strokeWidth={1.5} aria-hidden />
                    {t.staff.reactivate}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {dialog ? <StaffDialogs key={dialogKey} slug={slug} dialog={dialog} onClose={() => setDialog(null)} /> : null}
    </>
  );
}
