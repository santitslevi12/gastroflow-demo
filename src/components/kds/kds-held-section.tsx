"use client";

import { Button } from "@/components/ui/button";
import { KdsMoreMenu } from "@/components/kds/kds-item-menu";
import { hu } from "@/lib/i18n/hu";
import type { KdsItem } from "@/lib/kds/types";

/** Muted "Várakoztatva" list: held items of active orders, each with "Indítás most". */
export function KdsHeldSection({
  items,
  busy,
  onFire,
  onVoid,
}: {
  items: KdsItem[];
  busy: ReadonlySet<string>;
  onFire: (item: KdsItem) => void;
  onVoid: (items: KdsItem[], itemId: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="kds-held" className="border-t border-border pt-3">
      <div className="mb-2 flex items-baseline gap-3 px-1">
        <h2 id="kds-held" className="text-base font-semibold text-muted-foreground">
          {hu.kds.held.title}
        </h2>
        <span className="font-mono text-sm text-muted-foreground tabular-nums">{items.length}</span>
        <p className="text-sm text-muted-foreground">{hu.kds.held.hint}</p>
      </div>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(300px,1fr))] gap-2">
        {items.map((item) => (
          <li
            key={item.id}
            className="flex items-center gap-3 rounded-lg border border-border bg-background px-3 py-2 text-muted-foreground"
          >
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm">
                {item.tableLabel} <span className="font-mono tabular-nums">{hu.kds.ticketNo(item.ticketNo)}</span> ·{" "}
                {hu.kds.held.course[item.course]}
              </p>
              <p className="truncate text-base font-medium text-foreground/80">
                <span className="font-mono tabular-nums">{item.activeQty}</span> × {item.nameHu}
              </p>
              {item.note ? <p className="truncate text-sm">{item.note}</p> : null}
            </div>
            <Button
              variant="outline"
              className="h-12 shrink-0 px-4 text-base"
              disabled={busy.has(item.id)}
              onClick={() => onFire(item)}
            >
              {hu.kds.actions.fireNow}
            </Button>
            <KdsMoreMenu
              label={`${hu.kds.actions.more}: ${item.nameHu}`}
              disabled={busy.has(item.id)}
              onVoid={() => onVoid([item], item.id)}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}
