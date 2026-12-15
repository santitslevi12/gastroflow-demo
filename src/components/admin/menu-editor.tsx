"use client";

import { ListPlus, Pencil, Plus, SlidersHorizontal, Trash2 } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { CheckboxRow, ConfirmDialog, Field, NativeSelect, NumberInput, TextInput, parseIntText, useAdminMutation } from "@/components/admin/form";
import { FormDialog } from "@/components/admin/form-dialog";
import { MenuItemDialog } from "@/components/admin/menu-item-dialog";
import { ModifiersDialog } from "@/components/admin/modifiers-dialog";
import { Button } from "@/components/ui/button";
import { deactivateCategoryAction, deactivateMenuItemAction, saveCategoryAction } from "@/lib/actions/admin";
import type { AdminCategory, AdminMenuItem, AdminResult, Course, Station } from "@/lib/admin/types";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";

const t = hu.admin;

type Dialog =
  | { kind: "category"; category: AdminCategory | null }
  | { kind: "deactivateCategory"; category: AdminCategory }
  | { kind: "item"; item: AdminMenuItem | null; categoryId: string }
  | { kind: "deactivateItem"; item: AdminMenuItem }
  | { kind: "modifiers"; itemId: string }
  | null;

const COURSE_FOR_STATION: Record<Station, Course> = { kitchen: "main", bar: "drink" };

function CategoryDialog({
  slug,
  category,
  sortDefault,
  onClose,
}: {
  slug: string;
  category: AdminCategory | null;
  sortDefault: number;
  onClose: () => void;
}) {
  const [nameHu, setNameHu] = useState(category?.nameHu ?? "");
  const [nameEn, setNameEn] = useState(category?.nameEn ?? "");
  const [station, setStation] = useState<Station>(category?.station ?? "kitchen");
  const [course, setCourse] = useState<Course>(category?.defaultCourse ?? "main");
  const [sortOrder, setSortOrder] = useState(String(category?.sortOrder ?? sortDefault));
  const [isActive, setIsActive] = useState(category?.isActive ?? true);
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();

  return (
    <FormDialog
      open
      title={category ? t.menu.editCategory : t.menu.newCategory}
      busy={busy}
      error={error}
      onCancel={onClose}
      onSubmit={async () => {
        setBusy(true);
        const ok = await run(() =>
          saveCategoryAction(slug, {
            ...(category ? { id: category.id } : {}),
            nameHu,
            nameEn,
            station,
            defaultCourse: course,
            sortOrder: parseIntText(sortOrder) ?? 0,
            isActive,
          }),
        );
        setBusy(false);
        if (ok) onClose();
      }}
    >
      <Field label={t.menu.nameHu}>{(id) => <TextInput id={id} value={nameHu} onChange={setNameHu} maxLength={80} required />}</Field>
      <Field label={`${t.menu.nameEn} (${t.common.optional})`}>
        {(id) => <TextInput id={id} value={nameEn} onChange={setNameEn} maxLength={80} lang="en" />}
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label={t.menu.station}>
          {(id) => (
            <NativeSelect
              id={id}
              value={station}
              onChange={(next) => {
                setStation(next);
                if (!category) setCourse(COURSE_FOR_STATION[next]);
              }}
              options={(["kitchen", "bar"] as const).map((value) => ({ value, label: t.menu.stations[value] }))}
            />
          )}
        </Field>
        <Field label={t.menu.defaultCourse}>
          {(id) => (
            <NativeSelect
              id={id}
              value={course}
              onChange={setCourse}
              options={(["drink", "starter", "main", "dessert"] as const).map((value) => ({ value, label: t.menu.courses[value] }))}
            />
          )}
        </Field>
      </div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <Field label={t.common.sortOrder} className="w-28">{(id) => <NumberInput id={id} value={sortOrder} onChange={setSortOrder} />}</Field>
        <CheckboxRow checked={isActive} onChange={setIsActive} label={t.common.active} />
      </div>
    </FormDialog>
  );
}

function SimpleConfirm({
  title,
  description,
  label,
  action,
  onClose,
}: {
  title: string;
  description: string;
  label: string;
  action: () => Promise<AdminResult>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { run } = useAdminMutation();
  return (
    <ConfirmDialog
      open
      title={title}
      description={description}
      confirmLabel={label}
      busy={busy}
      onCancel={onClose}
      onConfirm={async () => {
        setBusy(true);
        const ok = await run(action);
        setBusy(false);
        if (ok) onClose();
      }}
    />
  );
}

function ItemRow({ item, onEdit, onModifiers, onDeactivate }: { item: AdminMenuItem; onEdit: () => void; onModifiers: () => void; onDeactivate: () => void }) {
  const optionCount = item.groups.reduce((sum, group) => sum + group.options.length, 0);
  return (
    <li className={cn("flex flex-wrap items-center gap-3 py-2.5", !item.isActive && "text-muted-foreground")}>
      <div className="min-w-48 flex-1">
        <p className="font-medium">{item.nameHu}</p>
        <p className="text-sm text-muted-foreground">
          {[
            item.nameEn,
            t.menu.vatRate(item.vatRate),
            item.allergens.length > 0 ? t.menu.allergenCount(item.allergens.length) : null,
            item.isActive ? null : t.common.inactive,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {item.isAvailable ? null : (
        <span className="rounded-md border border-warning bg-warning-tint px-2 py-0.5 text-xs font-medium text-warning">{t.menu.unavailable}</span>
      )}
      <span className="w-24 text-right tabular-nums">{formatHuf(item.priceHuf)}</span>
      <div className="flex flex-wrap gap-1.5">
        <Button variant="outline" className="h-9" onClick={onEdit}>
          <Pencil strokeWidth={1.5} aria-hidden />
          {t.common.edit}
        </Button>
        <Button variant="outline" className="h-9" onClick={onModifiers}>
          <SlidersHorizontal strokeWidth={1.5} aria-hidden />
          {`${t.menu.modifiers} (${optionCount})`}
        </Button>
        {item.isActive ? (
          <Button variant="outline" size="icon-lg" aria-label={`${t.menu.deactivateItem}: ${item.nameHu}`} onClick={onDeactivate}>
            <Trash2 strokeWidth={1.5} aria-hidden />
          </Button>
        ) : null}
      </div>
    </li>
  );
}

export function MenuEditor({ slug, categories }: { slug: string; categories: AdminCategory[] }) {
  const [dialog, setDialog] = useState<Dialog>(null);
  const [dialogKey, setDialogKey] = useState(0);
  const [showInactive, setShowInactive] = useState(false);
  const open = (next: Exclude<Dialog, null>) => {
    setDialogKey((key) => key + 1);
    setDialog(next);
  };
  const close = () => setDialog(null);
  const visible = categories.filter((category) => showInactive || category.isActive);
  const modifierItem =
    dialog?.kind === "modifiers"
      ? categories.flatMap((category) => category.items).find((item) => item.id === dialog.itemId) ?? null
      : null;

  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        <Button className="h-10" onClick={() => open({ kind: "category", category: null })}>
          <Plus strokeWidth={1.5} aria-hidden />
          {t.menu.addCategory}
        </Button>
        <CheckboxRow checked={showInactive} onChange={setShowInactive} label={t.common.showInactive} />
      </div>

      {categories.length === 0 ? <p className="text-sm text-muted-foreground">{t.menu.empty}</p> : null}

      {visible.map((category) => {
        const items = category.items.filter((item) => showInactive || item.isActive);
        return (
          <section key={category.id} aria-labelledby={`category-${category.id}`} className="rounded-lg border border-border bg-surface">
            <div className={cn("flex flex-wrap items-center gap-2 border-b border-border p-3", !category.isActive && "text-muted-foreground")}>
              <div className="min-w-40 flex-1">
                <h2 id={`category-${category.id}`} className="text-base font-semibold">
                  {category.nameHu}
                </h2>
                <p className="text-sm text-muted-foreground">
                  {[t.menu.stations[category.station], t.menu.courses[category.defaultCourse], category.isActive ? null : t.common.inactive]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
              </div>
              <Button variant="outline" className="h-9" onClick={() => open({ kind: "item", item: null, categoryId: category.id })}>
                <ListPlus strokeWidth={1.5} aria-hidden />
                {t.menu.addItem}
              </Button>
              <Button variant="outline" className="h-9" onClick={() => open({ kind: "category", category })}>
                <Pencil strokeWidth={1.5} aria-hidden />
                {t.common.edit}
              </Button>
              {category.isActive ? (
                <Button
                  variant="outline"
                  size="icon-lg"
                  aria-label={`${t.menu.deactivateCategory}: ${category.nameHu}`}
                  onClick={() => open({ kind: "deactivateCategory", category })}
                >
                  <Trash2 strokeWidth={1.5} aria-hidden />
                </Button>
              ) : null}
            </div>
            {items.length === 0 ? (
              <p className="p-3 text-sm text-muted-foreground">{t.menu.emptyCategory}</p>
            ) : (
              <ul className="divide-y divide-border px-3">
                {items.map((item) => (
                  <ItemRow
                    key={item.id}
                    item={item}
                    onEdit={() => open({ kind: "item", item, categoryId: category.id })}
                    onModifiers={() => open({ kind: "modifiers", itemId: item.id })}
                    onDeactivate={() => open({ kind: "deactivateItem", item })}
                  />
                ))}
              </ul>
            )}
          </section>
        );
      })}

      {dialog?.kind === "category" ? (
        <CategoryDialog
          key={dialogKey}
          slug={slug}
          category={dialog.category}
          sortDefault={(categories.length + 1) * 10}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "deactivateCategory" ? (
        <SimpleConfirm
          key={dialogKey}
          title={t.menu.deactivateCategory}
          description={t.menu.deactivateCategoryConfirm(dialog.category.nameHu)}
          label={t.common.deactivate}
          action={() => deactivateCategoryAction(slug, { id: dialog.category.id })}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "item" ? (
        <MenuItemDialog
          key={dialogKey}
          slug={slug}
          item={dialog.item}
          categoryId={dialog.categoryId}
          categories={categories}
          onClose={close}
        />
      ) : null}
      {dialog?.kind === "deactivateItem" ? (
        <SimpleConfirm
          key={dialogKey}
          title={t.menu.deactivateItem}
          description={t.menu.deactivateItemConfirm(dialog.item.nameHu)}
          label={t.common.deactivate}
          action={() => deactivateMenuItemAction(slug, { id: dialog.item.id })}
          onClose={close}
        />
      ) : null}
      {modifierItem ? <ModifiersDialog key={dialogKey} slug={slug} item={modifierItem} onClose={close} /> : null}
    </>
  );
}
