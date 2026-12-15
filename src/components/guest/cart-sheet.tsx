"use client";

import { MinusIcon, Plus, Trash2 } from "lucide-react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { isSelectionValid, unitPriceHuf, type CartLine, type MenuIndex } from "@/lib/guest/cart";
import type { GuestAccess, GuestItemDisplayStatus, OrderErrorCode, TableOrdersView } from "@/lib/guest/types";
import { localized, type GuestLang } from "@/lib/i18n/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";
import { formatHuf, formatPct } from "@/lib/money/format";

export type CartTab = "cart" | "table";
export type SubmitState = { kind: "idle" } | { kind: "submitting" } | { kind: "error"; code: OrderErrorCode | "network" };

const STATUS_TONE: Record<GuestItemDisplayStatus, string> = {
  pending_approval: "text-warning",
  rejected: "text-muted-foreground",
  cancelled: "text-muted-foreground",
  held: "text-muted-foreground",
  queued: "text-muted-foreground",
  preparing: "text-foreground",
  ready: "text-success",
  served: "text-muted-foreground",
};

export function CartSheet(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  tab: CartTab;
  onTabChange: (tab: CartTab) => void;
  lang: GuestLang;
  t: GuestDictionary;
  timezone: string;
  access: GuestAccess;
  canOrder: boolean;
  cart: CartLine[];
  index: MenuIndex;
  onQuantity: (key: string, quantity: number) => void;
  toggles: { mainAfterStarter: boolean; dessertNow: boolean };
  mainAfterStarter: boolean;
  onMainAfterStarter: (value: boolean) => void;
  dessertNow: boolean;
  onDessertNow: (value: boolean) => void;
  submit: SubmitState;
  onSubmit: () => void;
  notice: { ticketNo: number; status: "pending_approval" | "active" } | null;
  table: TableOrdersView | null;
  refreshFailed: boolean;
  onRetry: () => void;
}) {
  const { t } = props;
  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent
        side="bottom"
        closeLabel={t.close}
        className="surface-guest mx-auto flex data-[side=bottom]:h-[88dvh] w-full max-w-[430px] flex-col gap-0 rounded-t-lg bg-surface p-0"
      >
        <SheetTitle className="sr-only">{props.tab === "cart" ? t.cart.tabCart : t.cart.tabTable}</SheetTitle>
        <SheetDescription className="sr-only">{t.cart.tabTable}</SheetDescription>
        <Tabs
          value={props.tab}
          onValueChange={(value) => props.onTabChange(value === "table" ? "table" : "cart")}
          className="flex min-h-0 flex-1 flex-col gap-0"
        >
          <TabsList variant="line" className="w-full justify-start group-data-horizontal/tabs:h-14 gap-2 rounded-none border-b border-border px-4 pr-14">
            {props.canOrder && (
              <TabsTrigger value="cart" className="h-11 flex-none px-2 text-base">
                {t.cart.tabCart}
              </TabsTrigger>
            )}
            <TabsTrigger value="table" className="h-11 flex-none px-2 text-base">
              {t.cart.tabTable}
            </TabsTrigger>
          </TabsList>
          {props.canOrder && (
            <TabsContent value="cart" className="flex min-h-0 flex-col">
              <CartPanel {...props} />
            </TabsContent>
          )}
          <TabsContent value="table" className="min-h-0 overflow-y-auto">
            <TablePanel {...props} />
          </TabsContent>
        </Tabs>
      </SheetContent>
    </Sheet>
  );
}

function CartPanel(props: Parameters<typeof CartSheet>[0]) {
  const { t, lang, cart, index, submit } = props;
  const total = cart.reduce((sum, line) => {
    const item = index.get(line.menuItemId);
    return item ? sum + unitPriceHuf(item, line.optionIds) * line.quantity : sum;
  }, 0);
  const hasUnavailable = cart.some((line) => {
    const item = index.get(line.menuItemId);
    return !item || !item.isAvailable || !isSelectionValid(item, line.optionIds);
  });
  const submitting = submit.kind === "submitting";

  if (cart.length === 0) {
    return (
      <div className="px-4 py-10 text-center">
        <p className="font-medium">{t.cart.empty}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t.cart.emptyHint}</p>
      </div>
    );
  }

  return (
    <>
      <ul className="min-h-0 flex-1 divide-y divide-border overflow-y-auto px-4">
        {cart.map((line) => {
          const item = index.get(line.menuItemId);
          if (!item) return null;
          const chosen = new Set(line.optionIds);
          const modifiers = item.groups
            .flatMap((group) => group.options)
            .filter((option) => chosen.has(option.id))
            .map((option) => localized(lang, option.labelHu, option.labelEn));
          const lineOk = item.isAvailable && isSelectionValid(item, line.optionIds);
          return (
            <li key={line.key} className="flex gap-3 py-3">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{localized(lang, item.nameHu, item.nameEn)}</p>
                {modifiers.length > 0 && <p className="text-sm text-muted-foreground">{modifiers.join(", ")}</p>}
                {line.note && <p className="text-sm text-muted-foreground">„{line.note}”</p>}
                {!lineOk && <p className="text-sm font-medium text-destructive">{t.menu.soldOut}</p>}
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex items-center rounded-md border border-border">
                    <Button
                      variant="ghost"
                      className="size-11 rounded-r-none"
                      aria-label={t.cart.decrease}
                      disabled={submitting || line.quantity <= 1}
                      onClick={() => props.onQuantity(line.key, line.quantity - 1)}
                    >
                      <MinusIcon strokeWidth={1.5} />
                    </Button>
                    <span className="w-8 text-center tabular-nums">{line.quantity}</span>
                    <Button
                      variant="ghost"
                      className="size-11 rounded-l-none"
                      aria-label={t.cart.increase}
                      disabled={submitting || line.quantity >= 99}
                      onClick={() => props.onQuantity(line.key, line.quantity + 1)}
                    >
                      <Plus strokeWidth={1.5} />
                    </Button>
                  </div>
                  <Button
                    variant="ghost"
                    className="h-11 px-3 text-muted-foreground"
                    disabled={submitting}
                    onClick={() => props.onQuantity(line.key, 0)}
                  >
                    <Trash2 strokeWidth={1.5} />
                    {t.cart.remove}
                  </Button>
                </div>
              </div>
              <p className="font-medium tabular-nums">
                {formatHuf(unitPriceHuf(item, line.optionIds) * line.quantity)}
              </p>
            </li>
          );
        })}
      </ul>

      <div className="space-y-3 border-t border-border px-4 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]">
        {props.toggles.mainAfterStarter && (
          <div className="flex min-h-11 items-center justify-between gap-3">
            <label htmlFor="toggle-main-after-starter" className="text-sm">
              {t.cart.mainAfterStarter}
            </label>
            <Switch
              id="toggle-main-after-starter"
              checked={props.mainAfterStarter}
              onCheckedChange={props.onMainAfterStarter}
              disabled={submitting}
            />
          </div>
        )}
        {props.toggles.dessertNow && (
          <div className="flex min-h-11 items-center justify-between gap-3">
            <label htmlFor="toggle-dessert-now" className="text-sm">
              {t.cart.dessertNow}
            </label>
            <Switch
              id="toggle-dessert-now"
              checked={props.dessertNow}
              onCheckedChange={props.onDessertNow}
              disabled={submitting}
            />
          </div>
        )}
        <div className="flex items-baseline justify-between font-medium">
          <span>{t.cart.total}</span>
          <span className="tabular-nums">{formatHuf(total)}</span>
        </div>
        <p className="text-xs text-muted-foreground">{t.cart.priceNote}</p>
        {submit.kind === "error" && (
          <p role="alert" className="text-sm text-destructive">
            {t.orderErrors[submit.code]}
          </p>
        )}
        <Button
          className="h-12 w-full text-base hover:bg-primary-hover"
          disabled={submitting || hasUnavailable}
          onClick={props.onSubmit}
        >
          {submitting
            ? t.cart.submitting
            : submit.kind === "error" && (submit.code === "network" || submit.code === "unexpected")
              ? t.cart.retry
              : t.cart.submit}
        </Button>
      </div>
    </>
  );
}

function TablePanel(props: Parameters<typeof CartSheet>[0]) {
  const { t, lang, table, access, notice } = props;
  const timeFormatter = new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "hu-HU", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: props.timezone,
  });

  return (
    <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      {notice && (
        <p role="status" className="mt-4 rounded-md border border-border bg-success-tint px-3 py-2 text-sm text-success">
          {notice.status === "pending_approval" ? t.cart.sentPending(notice.ticketNo) : t.cart.sentActive(notice.ticketNo)}
        </p>
      )}
      {props.refreshFailed && (
        <div role="alert" className="mt-4 flex items-center justify-between gap-3 text-sm">
          <span className="text-destructive">{t.table.loadError}</span>
          <Button variant="outline" className="h-11" onClick={props.onRetry}>
            {t.table.retry}
          </Button>
        </div>
      )}

      {table === null ? (
        access.kind === "joinable" ? (
          <div className="space-y-3 py-6" aria-hidden="true">
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        ) : (
          <p className="py-8 text-center text-sm text-muted-foreground">
            {access.kind === "pin_needed" ? t.table.pinNeeded : t.banner.askWaiter}
          </p>
        )
      ) : table.orders.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t.table.empty}</p>
      ) : (
        <>
          {table.orders.map((order) => (
            <section key={order.id} className="border-b border-border py-3">
              <div className="flex items-baseline justify-between text-sm text-muted-foreground">
                <span className="font-mono tabular-nums">#{order.ticketNo}</span>
                <span className="tabular-nums">{t.table.orderedAt(timeFormatter.format(new Date(order.createdAt)))}</span>
              </div>
              <ul>
                {order.lines.map((line) => (
                  <li key={line.id} className="flex justify-between gap-3 py-2">
                    <div className="min-w-0">
                      <p className={cn((line.status === "rejected" || line.status === "cancelled") && "line-through text-muted-foreground")}>
                        <span className="tabular-nums">{line.quantity}×</span> {localized(lang, line.nameHu, line.nameEn)}
                      </p>
                      {line.modifiers.length > 0 && (
                        <p className="text-sm text-muted-foreground">
                          {line.modifiers.map((modifier) => localized(lang, modifier.labelHu, modifier.labelEn)).join(", ")}
                        </p>
                      )}
                      {line.note && <p className="text-sm text-muted-foreground">„{line.note}”</p>}
                      <p className={cn("text-xs font-medium", STATUS_TONE[line.status])}>{t.itemStatus[line.status]}</p>
                    </div>
                    <span className="shrink-0 tabular-nums">{line.lineTotalHuf > 0 ? formatHuf(line.lineTotalHuf) : ""}</span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
          <dl className="space-y-1 py-3 text-sm">
            <div className="flex justify-between">
              <dt>{t.table.subtotal}</dt>
              <dd className="tabular-nums">{formatHuf(table.subtotalHuf)}</dd>
            </div>
            {table.serviceFeeBasisPoints > 0 && (
              <div className="flex justify-between text-muted-foreground">
                <dt>{t.table.serviceFee(formatPct(table.serviceFeeBasisPoints))}</dt>
                <dd className="tabular-nums">{formatHuf(table.serviceFeeHuf)}</dd>
              </div>
            )}
            <div className="flex justify-between pt-1 font-medium">
              <dt>{t.table.estimatedTotal}</dt>
              <dd className="tabular-nums">{formatHuf(table.subtotalHuf + table.serviceFeeHuf)}</dd>
            </div>
          </dl>
          <p className="pb-4 text-xs text-muted-foreground">{t.table.feeNote}</p>
        </>
      )}
    </div>
  );
}
