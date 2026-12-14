import { Badge } from "@/components/ui/badge";
import { allergenLabels } from "@/lib/i18n/allergens";
import { hu } from "@/lib/i18n/hu";
import type { KdsItem } from "@/lib/kds/types";

/**
 * The cook-facing content of one item: quantity × Hungarian name, modifiers
 * as compact lines, the note as a high-contrast callout, and all allergens in
 * one small badge.
 */
export function KdsItemBody({ item, size = "lg" }: { item: KdsItem; size?: "lg" | "md" }) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <p className={size === "lg" ? "text-xl leading-snug font-semibold" : "text-lg leading-snug font-semibold"}>
        <span className="font-mono tabular-nums">{item.activeQty}</span>
        <span aria-hidden="true"> × </span>
        <span className="sr-only">{hu.kds.quantitySr}</span>
        {item.nameHu}
      </p>
      {item.modifiers.length > 0 ? (
        <ul className="text-base leading-snug text-muted-foreground">
          {item.modifiers.map((modifier, index) => (
            <li key={`${modifier.groupHu}-${modifier.labelHu}-${index}`}>{modifier.labelHu}</li>
          ))}
        </ul>
      ) : null}
      {item.note ? (
        <p className="rounded-md bg-warning px-2.5 py-1.5 text-base font-semibold text-primary-foreground">
          <span className="sr-only">{hu.kds.note}: </span>
          {item.note}
        </p>
      ) : null}
      {item.allergens.length > 0 ? (
        <Badge variant="outline" className="h-auto max-w-full self-start text-xs whitespace-normal">
          <span className="sr-only">{hu.kds.allergens}: </span>
          {item.allergens.map((code) => allergenLabels.hu[code]).join(" · ")}
        </Badge>
      ) : null}
    </div>
  );
}
