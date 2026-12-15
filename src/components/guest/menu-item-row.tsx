"use client";

import Image from "next/image";
import { useState } from "react";
import { cn } from "cn";
import type { GuestMenuItem } from "@/lib/guest/types";
import { localized, type GuestLang } from "@/lib/i18n/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";

/**
 * Editorial menu row (CLAUDE.md §8): text left, optional 88×88 image right.
 * A missing or broken image renders nothing, so the text takes the width.
 */
export function MenuItemRow({
  item,
  lang,
  t,
  onOpen,
}: {
  item: GuestMenuItem;
  lang: GuestLang;
  t: GuestDictionary;
  onOpen: (itemId: string) => void;
}) {
  const [imageBroken, setImageBroken] = useState(false);
  const name = localized(lang, item.nameHu, item.nameEn);
  const description = item.descriptionHu ? localized(lang, item.descriptionHu, item.descriptionEn) : null;
  const showImage = item.imageUrl !== null && !imageBroken;

  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(item.id)}
        className={cn(
          "flex w-full gap-4 py-4 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
          !item.isAvailable && "text-muted-foreground",
        )}
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="font-medium">{name}</span>
          {description && <span className="mt-1 line-clamp-2 text-sm text-muted-foreground">{description}</span>}
          <span className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-medium tabular-nums">{formatHuf(item.priceHuf)}</span>
            {!item.isAvailable && <span className="font-medium text-foreground">{t.menu.soldOut}</span>}
            {item.isAvailable && item.allergens.length > 0 && (
              <span className="text-xs text-muted-foreground tabular-nums">
                {t.menu.allergenCount(item.allergens.length)}
              </span>
            )}
          </span>
        </span>
        {showImage && (
          <Image
            src={item.imageUrl!}
            alt=""
            width={88}
            height={88}
            unoptimized
            onError={() => setImageBroken(true)}
            className="size-22 shrink-0 rounded-md object-cover"
          />
        )}
      </button>
    </li>
  );
}
