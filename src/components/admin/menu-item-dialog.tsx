"use client";

import Image from "next/image";
import { useState } from "react";
import { AllergenPicker, CheckboxRow, Field, NativeSelect, NumberInput, TextArea, TextInput, parseIntText, useAdminMutation } from "@/components/admin/form";
import { FormDialog } from "@/components/admin/form-dialog";
import { saveMenuItemAction } from "@/lib/actions/admin";
import type { AdminCategory, AdminMenuItem } from "@/lib/admin/types";
import type { AllergenCode } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;

/** Live preview: a broken or non-https URL shows nothing (same rule as the guest menu). */
function ImagePreview({ url }: { url: string }) {
  const [broken, setBroken] = useState<string | null>(null);
  const trimmed = url.trim();
  if (!/^https:\/\/\S+$/.test(trimmed) || !URL.canParse(trimmed) || broken === trimmed) return null;
  return (
    <Image
      src={trimmed}
      alt={t.menu.imagePreview}
      width={88}
      height={88}
      unoptimized
      onError={() => setBroken(trimmed)}
      className="size-22 rounded-md border border-border object-cover"
    />
  );
}

export function MenuItemDialog({
  slug,
  item,
  categoryId,
  categories,
  onClose,
}: {
  slug: string;
  item: AdminMenuItem | null;
  categoryId: string;
  categories: AdminCategory[];
  onClose: () => void;
}) {
  const [category, setCategory] = useState(item?.categoryId ?? categoryId);
  const [nameHu, setNameHu] = useState(item?.nameHu ?? "");
  const [nameEn, setNameEn] = useState(item?.nameEn ?? "");
  const [descriptionHu, setDescriptionHu] = useState(item?.descriptionHu ?? "");
  const [descriptionEn, setDescriptionEn] = useState(item?.descriptionEn ?? "");
  const [price, setPrice] = useState(item ? String(item.priceHuf) : "");
  const [vatRate, setVatRate] = useState<"5" | "27">(item ? (String(item.vatRate) as "5" | "27") : "5");
  const [allergens, setAllergens] = useState<AllergenCode[]>(item?.allergens ?? []);
  const [isAvailable, setIsAvailable] = useState(item?.isAvailable ?? true);
  const [isActive, setIsActive] = useState(item?.isActive ?? true);
  const [imageUrl, setImageUrl] = useState(item?.imageUrl ?? "");
  const [sortOrder, setSortOrder] = useState(String(item?.sortOrder ?? 0));
  const [busy, setBusy] = useState(false);
  const { run, error } = useAdminMutation();

  async function submit() {
    setBusy(true);
    const ok = await run(() =>
      saveMenuItemAction(slug, {
        ...(item ? { id: item.id } : {}),
        categoryId: category,
        nameHu,
        nameEn,
        descriptionHu,
        descriptionEn,
        priceHuf: parseIntText(price) ?? 0,
        vatRate: vatRate === "27" ? 27 : 5,
        allergens,
        isAvailable,
        imageUrl,
        sortOrder: parseIntText(sortOrder) ?? 0,
        isActive,
      }),
    );
    setBusy(false);
    if (ok) onClose();
  }

  return (
    <FormDialog open wide title={item ? t.menu.editItem : t.menu.newItem} busy={busy} error={error} onCancel={onClose} onSubmit={submit}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t.menu.nameHu}>{(id) => <TextInput id={id} value={nameHu} onChange={setNameHu} maxLength={120} required />}</Field>
        <Field label={`${t.menu.nameEn} (${t.common.optional})`}>
          {(id) => <TextInput id={id} value={nameEn} onChange={setNameEn} maxLength={120} lang="en" />}
        </Field>
        <Field label={`${t.menu.descriptionHu} (${t.common.optional})`}>
          {(id) => <TextArea id={id} value={descriptionHu} onChange={setDescriptionHu} maxLength={500} />}
        </Field>
        <Field label={`${t.menu.descriptionEn} (${t.common.optional})`}>
          {(id) => <TextArea id={id} value={descriptionEn} onChange={setDescriptionEn} maxLength={500} lang="en" />}
        </Field>
        <Field label={t.menu.category}>
          {(id) => (
            <NativeSelect
              id={id}
              value={category}
              onChange={setCategory}
              options={categories.map((entry) => ({
                value: entry.id,
                label: entry.isActive ? entry.nameHu : `${entry.nameHu} (${t.common.inactive})`,
              }))}
            />
          )}
        </Field>
        <div className="grid grid-cols-3 gap-3">
          <Field label={t.menu.price} className="col-span-2">
            {(id) => <NumberInput id={id} value={price} onChange={setPrice} required />}
          </Field>
          <Field label={t.menu.vat}>
            {(id) => (
              <NativeSelect
                id={id}
                value={vatRate}
                onChange={setVatRate}
                options={[
                  { value: "5", label: t.menu.vatRate(5) },
                  { value: "27", label: t.menu.vatRate(27) },
                ]}
              />
            )}
          </Field>
        </div>
      </div>

      <AllergenPicker legend={t.menu.allergens} value={allergens} onChange={setAllergens} />

      <div className="grid gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
        <Field label={`${t.menu.image} (${t.common.optional})`} hint={t.menu.imageHint}>
          {(id, hintId) => (
            <TextInput id={id} aria-describedby={hintId} value={imageUrl} onChange={setImageUrl} type="url" inputMode="url" />
          )}
        </Field>
        <ImagePreview url={imageUrl} />
      </div>

      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <Field label={t.common.sortOrder} className="w-28">
          {(id) => <NumberInput id={id} value={sortOrder} onChange={setSortOrder} />}
        </Field>
        <CheckboxRow checked={isAvailable} onChange={setIsAvailable} label={t.menu.available} />
        <CheckboxRow checked={isActive} onChange={setIsActive} label={t.common.active} />
      </div>
    </FormDialog>
  );
}
