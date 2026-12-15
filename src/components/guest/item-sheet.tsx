"use client";

import { MinusIcon, Plus } from "lucide-react";
import { useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { invalidGroupIds, isSelectionValid, lineAllergens, toggleOption, unitPriceHuf } from "@/lib/guest/cart";
import type { GuestMenuItem, GuestModifierGroup } from "@/lib/guest/types";
import { allergenLabels, type AllergenCode } from "@/lib/i18n/allergens";
import { localized, type GuestLang } from "@/lib/i18n/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";
import { formatHuf, formatHufDelta } from "@/lib/money/format";
import { ORDER_MAX_QUANTITY, ORDER_NOTE_MAX } from "@/lib/validation/guest";

export interface NewCartLine {
  menuItemId: string;
  quantity: number;
  optionIds: string[];
  note: string | null;
}

/**
 * Item bottom sheet: modifiers (min/max), live price, merged allergens, note,
 * quantity. The waiter POS reuses it with `surfaceClassName="surface-staff"`.
 */
export function ItemSheet({
  item,
  onClose,
  lang,
  t,
  canOrder,
  blockedText,
  excluded,
  onAdd,
  surfaceClassName = "surface-guest",
}: {
  surfaceClassName?: "surface-guest" | "surface-staff";
  item: GuestMenuItem | null;
  onClose: () => void;
  lang: GuestLang;
  t: GuestDictionary;
  canOrder: boolean;
  blockedText: string;
  excluded: ReadonlySet<AllergenCode>;
  onAdd: (line: NewCartLine) => void;
}) {
  return (
    <Sheet open={item !== null} onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        side="bottom"
        closeLabel={t.close}
        className={cn(
          surfaceClassName,
          "mx-auto flex max-h-[92dvh] w-full max-w-[430px] flex-col gap-0 rounded-t-lg bg-surface p-0",
        )}
      >
        {item && (
          <ItemSheetBody
            key={item.id}
            item={item}
            lang={lang}
            t={t}
            canOrder={canOrder}
            blockedText={blockedText}
            excluded={excluded}
            onAdd={onAdd}
          />
        )}
      </SheetContent>
    </Sheet>
  );
}

function requirementText(group: GuestModifierGroup, t: GuestDictionary): string {
  const rule =
    group.minSelect === group.maxSelect
      ? t.item.chooseExactly(group.minSelect)
      : group.minSelect === 0
        ? t.item.chooseUpTo(group.maxSelect)
        : t.item.chooseBetween(group.minSelect, group.maxSelect);
  return `${group.minSelect > 0 ? t.item.required : t.item.optional} · ${rule}`;
}

function ItemSheetBody({
  item,
  lang,
  t,
  canOrder,
  blockedText,
  excluded,
  onAdd,
}: {
  item: GuestMenuItem;
  lang: GuestLang;
  t: GuestDictionary;
  canOrder: boolean;
  blockedText: string;
  excluded: ReadonlySet<AllergenCode>;
  onAdd: (line: NewCartLine) => void;
}) {
  const [optionIds, setOptionIds] = useState<string[]>([]);
  const [quantity, setQuantity] = useState(1);
  const [note, setNote] = useState("");
  const [showErrors, setShowErrors] = useState(false);

  const name = localized(lang, item.nameHu, item.nameEn);
  const description = item.descriptionHu ? localized(lang, item.descriptionHu, item.descriptionEn) : null;
  const allergens = lineAllergens(item, optionIds);
  const unit = unitPriceHuf(item, optionIds);
  const invalid = new Set(invalidGroupIds(item, optionIds));
  const orderable = canOrder && item.isAvailable;

  function add() {
    if (!isSelectionValid(item, optionIds)) {
      setShowErrors(true);
      return;
    }
    onAdd({ menuItemId: item.id, quantity, optionIds, note: note.trim() || null });
  }

  return (
    <>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <SheetHeader className="gap-1 px-4 pt-5 pb-4 pr-12">
          <SheetTitle className="text-lg font-semibold">{name}</SheetTitle>
          {description ? (
            <SheetDescription>{description}</SheetDescription>
          ) : (
            <SheetDescription className="sr-only">{name}</SheetDescription>
          )}
          <p className="pt-1 font-medium tabular-nums">
            {formatHuf(item.priceHuf)}
            {!item.isAvailable && <span className="ml-3 text-sm">{t.menu.soldOut}</span>}
          </p>
        </SheetHeader>

        <section className="border-t border-border px-4 py-4 text-sm">
          <h3 className="font-medium">{t.allergens.contains}</h3>
          <p className="mt-1 text-muted-foreground" aria-live="polite">
            {allergens.length > 0
              ? allergens.map((code) => allergenLabels[lang][code]).join(", ")
              : t.allergens.none}
          </p>
          <p className="mt-2 text-xs text-muted-foreground">{t.allergens.crossContamination}</p>
        </section>

        {item.groups.map((group) => {
          const multi = !(group.minSelect === 1 && group.maxSelect === 1);
          const hasError = showErrors && invalid.has(group.id);
          return (
            <fieldset key={group.id} className="border-t border-border px-4 py-4">
              <legend className="sr-only">{localized(lang, group.nameHu, group.nameEn)}</legend>
              <div className="flex items-baseline justify-between gap-3" aria-hidden="true">
                <span className="font-medium">{localized(lang, group.nameHu, group.nameEn)}</span>
                <span className={cn("text-xs", hasError ? "text-destructive" : "text-muted-foreground")}>
                  {requirementText(group, t)}
                </span>
              </div>
              <p className="sr-only">{requirementText(group, t)}</p>
              <div className="mt-2 flex flex-col">
                {group.options.map((option) => {
                  const checked = optionIds.includes(option.id);
                  const excludedHit = option.allergens.some((code) => excluded.has(code));
                  return (
                    <label
                      key={option.id}
                      className={cn(
                        "flex min-h-11 items-center gap-3 py-1 text-sm",
                        (!option.isAvailable || !orderable) && "opacity-60",
                      )}
                    >
                      <input
                        type={multi ? "checkbox" : "radio"}
                        name={group.id}
                        checked={checked}
                        disabled={!option.isAvailable || !orderable}
                        onChange={() => setOptionIds((current) => toggleOption(item, current, option.id))}
                        className="size-4 shrink-0 accent-primary"
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span>{localized(lang, option.labelHu, option.labelEn)}</span>
                        {!option.isAvailable && <span className="text-xs">{t.menu.soldOut}</span>}
                        {option.isAvailable && excludedHit && (
                          <span className="text-xs text-warning">{t.allergens.excludedOption}</span>
                        )}
                      </span>
                      <span className="text-muted-foreground tabular-nums">{formatHufDelta(option.priceDeltaHuf)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
          );
        })}

        {orderable && (
          <div className="border-t border-border px-4 py-4">
            <label htmlFor={`note-${item.id}`} className="text-sm font-medium">
              {t.item.note}
            </label>
            <textarea
              id={`note-${item.id}`}
              value={note}
              maxLength={ORDER_NOTE_MAX}
              rows={2}
              placeholder={t.item.notePlaceholder}
              onChange={(event) => setNote(event.target.value.slice(0, ORDER_NOTE_MAX))}
              className="mt-2 w-full resize-none rounded-md border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
            <p className="mt-1 text-right text-xs text-muted-foreground tabular-nums">{t.item.noteCounter(note.length)}</p>
          </div>
        )}
      </div>

      <div className="border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {showErrors && invalid.size > 0 && (
          <p role="alert" className="pb-2 text-sm text-destructive">
            {t.item.selectionMissing}
          </p>
        )}
        {orderable ? (
          <div className="flex items-center gap-3">
            <div className="flex items-center rounded-md border border-border">
              <Button
                variant="ghost"
                className="size-11 rounded-r-none"
                aria-label={t.item.decrease}
                disabled={quantity <= 1}
                onClick={() => setQuantity((value) => Math.max(1, value - 1))}
              >
                <MinusIcon strokeWidth={1.5} />
              </Button>
              <span className="w-8 text-center font-medium tabular-nums" aria-live="polite">
                <span className="sr-only">{t.item.quantity}: </span>
                {quantity}
              </span>
              <Button
                variant="ghost"
                className="size-11 rounded-l-none"
                aria-label={t.item.increase}
                disabled={quantity >= ORDER_MAX_QUANTITY}
                onClick={() => setQuantity((value) => Math.min(ORDER_MAX_QUANTITY, value + 1))}
              >
                <Plus strokeWidth={1.5} />
              </Button>
            </div>
            <Button className="h-11 flex-1 text-base tabular-nums hover:bg-primary-hover" onClick={add}>
              {t.item.addToCart(formatHuf(unit * quantity))}
            </Button>
          </div>
        ) : (
          <p className="py-2 text-sm text-muted-foreground">{item.isAvailable ? blockedText : t.menu.soldOut}</p>
        )}
      </div>
    </>
  );
}
