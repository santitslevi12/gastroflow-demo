"use client";

import { Minus, Plus, Search } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { cn } from "cn";
import { ItemSheet, type NewCartLine } from "@/components/guest/item-sheet";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { submitWaiterOrderAction } from "@/lib/actions/waiter";
import {
  addLine,
  applyAvailability,
  cartCount,
  cartTotalHuf,
  coursingToggles,
  indexMenu,
  newIdempotencyKey,
  setLineQuantity,
  toOrderInput,
  type CartLine,
} from "@/lib/guest/cart";
import type { GuestMenu, GuestMenuItem, MenuAvailability } from "@/lib/guest/types";
import { hu } from "@/lib/i18n/hu";
import { formatHuf } from "@/lib/money/format";
import { POS_ALL, POS_POPULAR, isQuickAdd, posItems } from "@/lib/waiter/pos";
import type { WaiterWorkspace } from "@/lib/waiter/types";

const t = hu.waiter;
const NO_EXCLUSIONS = new Set<never>();

/**
 * Manual POS entry ("Új tétel felvétele"): category chips + search + "Gyakori",
 * one tap adds an item without required choices, the guest item sheet (staff
 * variant) handles modifiers. Submit goes through create_order_tx as a waiter
 * order (always active, same idempotency and coursing rules).
 */
export function WaiterPosSheet({
  open,
  onOpenChange,
  slug,
  workspace,
  menu: baseMenu,
  availability,
  popularItemIds,
  onSubmitted,
  onUnauthorized,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slug: string;
  workspace: WaiterWorkspace;
  menu: GuestMenu;
  availability: MenuAvailability;
  popularItemIds: string[];
  onSubmitted: () => void;
  onUnauthorized: () => void;
}) {
  const menu = useMemo(() => applyAvailability(baseMenu, availability), [baseMenu, availability]);
  const index = useMemo(() => indexMenu(menu), [menu]);
  const [chip, setChip] = useState(popularItemIds.length > 0 ? POS_POPULAR : POS_ALL);
  const [query, setQuery] = useState("");
  const [cart, setCart] = useState<CartLine[]>([]);
  const [sheetItem, setSheetItem] = useState<GuestMenuItem | null>(null);
  const [mainAfterStarter, setMainAfterStarter] = useState(true);
  const [dessertNow, setDessertNow] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const keyRef = useRef<string | null>(null);
  const lineKey = useRef(0);

  const items = posItems(menu, { chip, query, popularItemIds });
  const toggles = coursingToggles(cart, index, workspace.hasPendingStarter);
  const count = cartCount(cart);
  const chips = [
    ...(popularItemIds.length > 0 ? [{ value: POS_POPULAR, label: t.pos.popular }] : []),
    { value: POS_ALL, label: hu.waiter.zones.all },
    ...menu.categories.map((category) => ({ value: category.id, label: category.nameHu })),
  ];

  function changeCart(next: CartLine[]) {
    keyRef.current = null; // any cart change → a new order attempt
    setCart(next);
  }

  function add(line: NewCartLine) {
    lineKey.current += 1;
    changeCart(addLine(cart, line, `line-${lineKey.current}`));
    const item = index.get(line.menuItemId);
    if (item) toast.success(t.pos.added(item.nameHu), { duration: 1_500 });
  }

  function pick(item: GuestMenuItem) {
    if (!item.isAvailable) return;
    if (isQuickAdd(item)) add({ menuItemId: item.id, quantity: 1, optionIds: [], note: null });
    else setSheetItem(item);
  }

  async function submit() {
    if (cart.length === 0 || submitting) return;
    keyRef.current ??= newIdempotencyKey();
    setSubmitting(true);
    try {
      const result = await submitWaiterOrderAction(slug, {
        tableSessionId: workspace.sessionId,
        order: toOrderInput(cart, keyRef.current, {
          mainAfterStarter: toggles.mainAfterStarter ? mainAfterStarter : true,
          dessertNow: toggles.dessertNow ? dessertNow : false,
        }),
      });
      if (!result.ok) {
        if (result.code === "unauthorized") onUnauthorized();
        else toast.error(t.errors[result.code]);
        return;
      }
      toast.success(t.pos.sent(result.ticketNo));
      keyRef.current = null;
      setCart([]);
      setQuery("");
      onOpenChange(false);
      onSubmitted();
    } catch {
      // Keep the key: a retry after a network error must not duplicate the order.
      toast.error(t.errors.network);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <>
      <Sheet open={open} onOpenChange={(next) => (!submitting ? onOpenChange(next) : undefined)}>
        <SheetContent
          side="right"
          closeLabel={hu.ui.close}
          className="surface-staff flex w-full flex-col gap-0 bg-surface p-0 sm:max-w-lg"
        >
          <SheetHeader className="border-b border-border px-4 py-4 pr-12">
            <SheetTitle>{t.pos.title(workspace.tableLabel)}</SheetTitle>
            <SheetDescription>{t.pos.description}</SheetDescription>
          </SheetHeader>

          <div className="flex flex-col gap-2 border-b border-border px-4 py-3">
            <label htmlFor="pos-search" className="sr-only">
              {t.pos.search}
            </label>
            <div className="relative">
              <Search
                strokeWidth={1.5}
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="pos-search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t.pos.searchPlaceholder}
                className="h-11 pl-9 text-base"
                autoComplete="off"
              />
            </div>
            <div role="radiogroup" aria-label={t.pos.categories} className="flex gap-2 overflow-x-auto pb-1">
              {chips.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  role="radio"
                  aria-checked={chip === option.value}
                  onClick={() => {
                    setChip(option.value);
                    setQuery("");
                  }}
                  className={cn(
                    "h-11 shrink-0 rounded-md border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                    chip === option.value && query === ""
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-border hover:bg-muted",
                  )}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <ul className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
            {items.length === 0 && <li className="px-4 py-6 text-sm text-muted-foreground">{t.pos.noResults}</li>}
            {items.map((item) => (
              <li key={item.id} className="border-b border-border">
                <button
                  type="button"
                  disabled={!item.isAvailable}
                  onClick={() => pick(item)}
                  className="flex min-h-12 w-full items-center gap-3 px-4 py-2 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset disabled:opacity-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="block">{item.nameHu}</span>
                    {!item.isAvailable && <span className="block text-xs text-danger">{t.pos.soldOut}</span>}
                  </span>
                  <span className="text-sm tabular-nums">{formatHuf(item.priceHuf)}</span>
                </button>
              </li>
            ))}
          </ul>

          <section aria-labelledby="pos-cart" className="max-h-[45dvh] overflow-y-auto border-t border-border">
            <h3 id="pos-cart" className="px-4 pt-3 text-sm font-semibold">
              {t.pos.cart}
            </h3>
            {cart.length === 0 ? (
              <p className="px-4 pt-1 pb-3 text-sm text-muted-foreground">{t.pos.cartEmpty}</p>
            ) : (
              <ul className="px-4 pb-2">
                {cart.map((line) => {
                  const item = index.get(line.menuItemId);
                  if (!item) return null;
                  const labels = item.groups
                    .flatMap((group) => group.options)
                    .filter((option) => line.optionIds.includes(option.id))
                    .map((option) => option.labelHu);
                  return (
                    <li key={line.key} className="flex items-center gap-2 border-b border-border py-2 last:border-b-0">
                      <span className="min-w-0 flex-1 text-sm">
                        <span className="block">{item.nameHu}</span>
                        {(labels.length > 0 || line.note) && (
                          <span className="block text-xs text-muted-foreground">
                            {[labels.join(", "), line.note].filter(Boolean).join(" · ")}
                          </span>
                        )}
                      </span>
                      <div className="flex items-center rounded-md border border-border">
                        <Button
                          variant="ghost"
                          className="size-11 rounded-r-none"
                          aria-label={`${t.pos.decrease}: ${item.nameHu}`}
                          onClick={() => changeCart(setLineQuantity(cart, line.key, line.quantity - 1))}
                        >
                          <Minus strokeWidth={1.5} aria-hidden />
                        </Button>
                        <span className="w-7 text-center text-sm font-medium tabular-nums">{line.quantity}</span>
                        <Button
                          variant="ghost"
                          className="size-11 rounded-l-none"
                          aria-label={`${t.pos.increase}: ${item.nameHu}`}
                          onClick={() => changeCart(setLineQuantity(cart, line.key, line.quantity + 1))}
                        >
                          <Plus strokeWidth={1.5} aria-hidden />
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
            {(toggles.mainAfterStarter || toggles.dessertNow) && (
              <div className="flex flex-col gap-2 px-4 pb-2">
                {toggles.mainAfterStarter && (
                  <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
                    {hu.guest.cart.mainAfterStarter}
                    <Switch checked={mainAfterStarter} onCheckedChange={(value) => { keyRef.current = null; setMainAfterStarter(value); }} />
                  </label>
                )}
                {toggles.dessertNow && (
                  <label className="flex min-h-11 items-center justify-between gap-3 text-sm">
                    {hu.guest.cart.dessertNow}
                    <Switch checked={dessertNow} onCheckedChange={(value) => { keyRef.current = null; setDessertNow(value); }} />
                  </label>
                )}
              </div>
            )}
          </section>

          <div className="flex flex-col gap-2 border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
            <p className="flex items-baseline justify-between text-sm">
              <span>{t.pos.total}</span>
              <span className="font-semibold tabular-nums">{formatHuf(cartTotalHuf(cart, index))}</span>
            </p>
            <Button className="h-12 text-base" disabled={cart.length === 0 || submitting} onClick={() => void submit()}>
              {submitting ? t.pos.submitting : t.pos.submit(count)}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <ItemSheet
        item={sheetItem}
        onClose={() => setSheetItem(null)}
        lang="hu"
        t={hu.guest}
        canOrder
        blockedText=""
        excluded={NO_EXCLUSIONS}
        surfaceClassName="surface-staff"
        onAdd={(line) => {
          add(line);
          setSheetItem(null);
        }}
      />
    </>
  );
}
