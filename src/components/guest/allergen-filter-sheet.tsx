"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { ALLERGEN_CODES, allergenLabels, type AllergenCode } from "@/lib/i18n/allergens";
import type { GuestLang } from "@/lib/i18n/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";

/** EU-14 exclusion filter with the cross-contamination note (CLAUDE.md §5.6). */
export function AllergenFilterSheet({
  open,
  onOpenChange,
  lang,
  t,
  excluded,
  onChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  lang: GuestLang;
  t: GuestDictionary;
  excluded: ReadonlySet<AllergenCode>;
  onChange: (next: ReadonlySet<AllergenCode>) => void;
}) {
  function toggle(code: AllergenCode) {
    const next = new Set(excluded);
    if (next.has(code)) next.delete(code);
    else next.add(code);
    onChange(next);
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="bottom"
        closeLabel={t.close}
        className="surface-guest mx-auto flex max-h-[92dvh] w-full max-w-[430px] flex-col gap-0 rounded-t-lg bg-surface p-0"
      >
        <SheetHeader className="px-4 pt-5 pb-3 pr-12">
          <SheetTitle className="text-lg font-semibold">{t.allergens.title}</SheetTitle>
          <SheetDescription>{t.allergens.description}</SheetDescription>
        </SheetHeader>
        <fieldset className="min-h-0 flex-1 overflow-y-auto px-4">
          <legend className="sr-only">{t.allergens.title}</legend>
          <div className="grid grid-cols-2 gap-x-4">
            {ALLERGEN_CODES.map((code) => (
              <label key={code} className="flex min-h-11 items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  checked={excluded.has(code)}
                  onChange={() => toggle(code)}
                  className="size-4 shrink-0 accent-primary"
                />
                {allergenLabels[lang][code]}
              </label>
            ))}
          </div>
          <p className="py-4 text-xs text-muted-foreground">{t.allergens.crossContamination}</p>
        </fieldset>
        <div className="flex gap-2 border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <Button variant="outline" className="h-11 flex-1" disabled={excluded.size === 0} onClick={() => onChange(new Set())}>
            {t.allergens.clear}
          </Button>
          <Button className="h-11 flex-1 hover:bg-primary-hover" onClick={() => onOpenChange(false)}>
            {t.allergens.done}
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
