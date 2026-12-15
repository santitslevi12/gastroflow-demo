"use client";

import { Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import {
  AllergenPicker,
  CheckboxRow,
  Field,
  InlineError,
  NumberInput,
  TextInput,
  parseIntText,
  useAdminMutation,
} from "@/components/admin/form";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  deleteModifierGroupAction,
  deleteModifierOptionAction,
  saveModifierGroupAction,
  saveModifierOptionAction,
} from "@/lib/actions/admin";
import type { AdminGroup, AdminMenuItem, AdminOption, AdminResult, AdminSaveResult } from "@/lib/admin/types";
import type { AllergenCode } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";
import { formatHuf, formatHufDelta } from "@/lib/money/format";

const t = hu.admin;

type Mode =
  | { view: "list" }
  | { view: "group"; group: AdminGroup | null }
  | { view: "option"; groupId: string; option: AdminOption | null }
  | { view: "deleteGroup"; group: AdminGroup }
  | { view: "deleteOption"; option: AdminOption };

function GroupForm({ slug, item, group, onDone }: { slug: string; item: AdminMenuItem; group: AdminGroup | null; onDone: () => void }) {
  const [nameHu, setNameHu] = useState(group?.nameHu ?? "");
  const [nameEn, setNameEn] = useState(group?.nameEn ?? "");
  const [min, setMin] = useState(String(group?.minSelect ?? 0));
  const [max, setMax] = useState(String(group?.maxSelect ?? 1));
  const [sortOrder, setSortOrder] = useState(String(group?.sortOrder ?? (item.groups.length + 1) * 10));
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const ok = await run(() =>
          saveModifierGroupAction(slug, {
            ...(group ? { id: group.id } : {}),
            menuItemId: item.id,
            nameHu,
            nameEn,
            minSelect: parseIntText(min) ?? -1,
            maxSelect: parseIntText(max) ?? -1,
            sortOrder: parseIntText(sortOrder) ?? 0,
          }),
        );
        setBusy(false);
        if (ok) onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.menu.groupName}>{(id) => <TextInput id={id} value={nameHu} onChange={setNameHu} maxLength={80} required />}</Field>
        <Field label={`${t.menu.groupNameEn} (${t.common.optional})`}>
          {(id) => <TextInput id={id} value={nameEn} onChange={setNameEn} maxLength={80} lang="en" />}
        </Field>
      </div>
      <div className="grid grid-cols-3 gap-3">
        <Field label={t.menu.minSelect}>{(id) => <NumberInput id={id} value={min} onChange={setMin} />}</Field>
        <Field label={t.menu.maxSelect}>{(id) => <NumberInput id={id} value={max} onChange={setMax} />}</Field>
        <Field label={t.common.sortOrder}>{(id) => <NumberInput id={id} value={sortOrder} onChange={setSortOrder} />}</Field>
      </div>
      <InlineError message={error} />
      <FormButtons busy={busy} onCancel={onDone} />
    </form>
  );
}

function OptionForm({
  slug,
  groupId,
  option,
  sortDefault,
  onDone,
}: {
  slug: string;
  groupId: string;
  option: AdminOption | null;
  sortDefault: number;
  onDone: () => void;
}) {
  const [labelHu, setLabelHu] = useState(option?.labelHu ?? "");
  const [labelEn, setLabelEn] = useState(option?.labelEn ?? "");
  const [delta, setDelta] = useState(String(option?.priceDeltaHuf ?? 0));
  const [allergens, setAllergens] = useState<AllergenCode[]>(option?.allergens ?? []);
  const [isAvailable, setIsAvailable] = useState(option?.isAvailable ?? true);
  const [sortOrder, setSortOrder] = useState(String(option?.sortOrder ?? sortDefault));
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();

  return (
    <form
      className="grid gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        const ok = await run(() =>
          saveModifierOptionAction(slug, {
            ...(option ? { id: option.id } : {}),
            groupId,
            labelHu,
            labelEn,
            priceDeltaHuf: parseIntText(delta) ?? 0,
            allergens,
            isAvailable,
            sortOrder: parseIntText(sortOrder) ?? 0,
          }),
        );
        setBusy(false);
        if (ok) onDone();
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.menu.optionLabel}>{(id) => <TextInput id={id} value={labelHu} onChange={setLabelHu} maxLength={80} required />}</Field>
        <Field label={`${t.menu.optionLabelEn} (${t.common.optional})`}>
          {(id) => <TextInput id={id} value={labelEn} onChange={setLabelEn} maxLength={80} lang="en" />}
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <Field label={t.menu.priceDelta} className="w-36">{(id) => <NumberInput id={id} value={delta} onChange={setDelta} />}</Field>
        <Field label={t.common.sortOrder} className="w-28">{(id) => <NumberInput id={id} value={sortOrder} onChange={setSortOrder} />}</Field>
        <CheckboxRow checked={isAvailable} onChange={setIsAvailable} label={t.menu.available} />
      </div>
      <AllergenPicker legend={t.menu.allergens} value={allergens} onChange={setAllergens} />
      <InlineError message={error} />
      <FormButtons busy={busy} onCancel={onDone} />
    </form>
  );
}

function FormButtons({ busy, onCancel }: { busy: boolean; onCancel: () => void }) {
  return (
    <div className="flex justify-end gap-2">
      <Button type="button" variant="outline" className="h-10" disabled={busy} onClick={onCancel}>
        {t.common.cancel}
      </Button>
      <Button type="submit" className="h-10" disabled={busy}>
        {busy ? t.common.saving : t.common.save}
      </Button>
    </div>
  );
}

function DeleteConfirm({
  description,
  label,
  action,
  onDone,
}: {
  description: string;
  label: string;
  action: () => Promise<AdminResult | AdminSaveResult>;
  onDone: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();
  return (
    <div className="grid gap-4">
      <p className="text-sm">{description}</p>
      <InlineError message={error} />
      <div className="flex justify-end gap-2">
        <Button variant="outline" className="h-10" disabled={busy} onClick={onDone}>
          {t.common.cancel}
        </Button>
        <Button
          variant="destructive"
          className="h-10"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            const ok = await run(action);
            setBusy(false);
            if (ok) onDone();
          }}
        >
          {label}
        </Button>
      </div>
    </div>
  );
}

/** Modifier groups and options of one menu item (hard delete, DECISIONS.md Phase 5). */
export function ModifiersDialog({ slug, item, onClose }: { slug: string; item: AdminMenuItem; onClose: () => void }) {
  const [mode, setMode] = useState<Mode>({ view: "list" });
  const toList = () => setMode({ view: "list" });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="surface-staff max-h-[92vh] gap-4 overflow-y-auto bg-surface p-5 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{`${t.menu.modifiers} — ${item.nameHu}`}</DialogTitle>
          <DialogDescription className="tabular-nums">{formatHuf(item.priceHuf)}</DialogDescription>
        </DialogHeader>

        {mode.view === "group" ? (
          <GroupForm slug={slug} item={item} group={mode.group} onDone={toList} />
        ) : mode.view === "option" ? (
          <OptionForm
            slug={slug}
            groupId={mode.groupId}
            option={mode.option}
            sortDefault={((item.groups.find((group) => group.id === mode.groupId)?.options.length ?? 0) + 1) * 10}
            onDone={toList}
          />
        ) : mode.view === "deleteGroup" ? (
          <DeleteConfirm
            description={t.menu.deleteGroupConfirm(mode.group.nameHu)}
            label={t.menu.deleteGroup}
            action={() => deleteModifierGroupAction(slug, { id: mode.group.id })}
            onDone={toList}
          />
        ) : mode.view === "deleteOption" ? (
          <DeleteConfirm
            description={t.menu.deleteOptionConfirm(mode.option.labelHu)}
            label={t.menu.deleteOption}
            action={() => deleteModifierOptionAction(slug, { id: mode.option.id })}
            onDone={toList}
          />
        ) : (
          <div className="grid gap-4">
            {item.groups.length === 0 ? <p className="text-sm text-muted-foreground">{t.menu.noModifiers}</p> : null}
            {item.groups.map((group) => (
              <section key={group.id} className="border-b border-border pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="flex-1 font-semibold">
                    {group.nameHu}
                    <span className="ml-2 text-sm font-normal text-muted-foreground tabular-nums">
                      {t.menu.selectRange(group.minSelect, group.maxSelect)}
                    </span>
                  </h3>
                  <Button variant="outline" size="sm" onClick={() => setMode({ view: "group", group })}>
                    <Pencil strokeWidth={1.5} aria-hidden />
                    {t.common.edit}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => setMode({ view: "deleteGroup", group })}>
                    <Trash2 strokeWidth={1.5} aria-hidden />
                    {t.common.delete}
                  </Button>
                </div>
                <ul className="mt-2 divide-y divide-border">
                  {group.options.map((option) => (
                    <li key={option.id} className={cn("flex flex-wrap items-center gap-2 py-1.5 text-sm", !option.isAvailable && "text-muted-foreground")}>
                      <span className="flex-1">
                        {option.labelHu}
                        {option.isAvailable ? null : ` · ${t.menu.unavailable}`}
                        {option.allergens.length > 0 ? ` · ${t.menu.allergenCount(option.allergens.length)}` : null}
                      </span>
                      <span className="tabular-nums">{formatHufDelta(option.priceDeltaHuf)}</span>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${t.common.edit}: ${option.labelHu}`}
                        onClick={() => setMode({ view: "option", groupId: group.id, option })}
                      >
                        <Pencil strokeWidth={1.5} aria-hidden />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`${t.common.delete}: ${option.labelHu}`}
                        onClick={() => setMode({ view: "deleteOption", option })}
                      >
                        <Trash2 strokeWidth={1.5} aria-hidden />
                      </Button>
                    </li>
                  ))}
                </ul>
                <Button variant="outline" size="sm" className="mt-2" onClick={() => setMode({ view: "option", groupId: group.id, option: null })}>
                  <Plus strokeWidth={1.5} aria-hidden />
                  {t.menu.addOption}
                </Button>
              </section>
            ))}
            <div>
              <Button className="h-10" onClick={() => setMode({ view: "group", group: null })}>
                <Plus strokeWidth={1.5} aria-hidden />
                {t.menu.addGroup}
              </Button>
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
