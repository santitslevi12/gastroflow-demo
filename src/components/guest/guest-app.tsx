"use client";

import { BellRing, SlidersHorizontal } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { AllergenFilterSheet } from "@/components/guest/allergen-filter-sheet";
import { CartSheet, type CartTab, type SubmitState } from "@/components/guest/cart-sheet";
import { categorySectionId, GuestHeader } from "@/components/guest/guest-header";
import { ItemSheet, type NewCartLine } from "@/components/guest/item-sheet";
import { MenuItemRow } from "@/components/guest/menu-item-row";
import { ServiceCallSheet, type CallState } from "@/components/guest/service-call-sheet";
import { SessionPinDialog } from "@/components/guest/session-pin-dialog";
import { Button } from "@/components/ui/button";
import { LiveStatus } from "@/components/ui/live-status";
import {
  joinTableAction,
  serviceCallAction,
  setGuestLanguageAction,
  submitOrderAction,
  submitSessionPinAction,
} from "@/lib/actions/guest";
import {
  addLine,
  applyAvailability,
  cartCount,
  cartTotalHuf,
  coursingToggles,
  indexMenu,
  isHiddenByFilter,
  newIdempotencyKey,
  restoreCart,
  setLineQuantity,
  toOrderInput,
  type CartLine,
} from "@/lib/guest/cart";
import { bottomBarEntry } from "@/lib/guest/bottom-bar";
import { readCart, serverCart, subscribeCart, writeCart } from "@/lib/guest/cart-store";
import type { GuestMenu, GuestSnapshot, SubmitOrderResult } from "@/lib/guest/types";
import type { AllergenCode } from "@/lib/i18n/allergens";
import { guestDictionary, localized, type GuestLang } from "@/lib/i18n/guest";
import { formatHuf } from "@/lib/money/format";
import { useLiveSync } from "@/lib/realtime/use-live-sync";
import type { ServiceCallReason } from "@/lib/validation/guest";

/** Minimum gap between automatic join attempts (protects the ip + table join bucket). */
const JOIN_RETRY_MS = 60_000;
/** Automatic retries (same idempotency key) when the submit request itself fails. */
const SUBMIT_ATTEMPTS = 3;

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export interface GuestAppProps {
  slug: string;
  qrToken: string;
  restaurantName: string;
  table: { number: number; label: string | null };
  timezone: string;
  menu: GuestMenu;
  initialSnapshot: GuestSnapshot;
  initialLang: GuestLang;
}

export function GuestApp({
  slug,
  qrToken,
  restaurantName,
  table,
  timezone,
  menu: renderedMenu,
  initialSnapshot,
  initialLang,
}: GuestAppProps) {
  const [lang, setLang] = useState<GuestLang>(initialLang);
  const t = guestDictionary(lang);
  const [snapshot, setSnapshot] = useState<GuestSnapshot>(initialSnapshot);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [excluded, setExcluded] = useState<ReadonlySet<AllergenCode>>(() => new Set());
  const [openItemId, setOpenItemId] = useState<string | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [cartTab, setCartTab] = useState<CartTab>("cart");
  const [callsOpen, setCallsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [pinOpen, setPinOpen] = useState(false);
  const [mainAfterStarter, setMainAfterStarter] = useState(true);
  const [dessertNow, setDessertNow] = useState(false);
  const [submit, setSubmit] = useState<SubmitState>({ kind: "idle" });
  const [notice, setNotice] = useState<{ ticketNo: number; status: "pending_approval" | "active" } | null>(null);
  const [callState, setCallState] = useState<CallState>({});

  const menu = useMemo(() => applyAvailability(renderedMenu, snapshot.availability), [renderedMenu, snapshot.availability]);
  const index = useMemo(() => indexMenu(menu), [menu]);

  const subscribe = useCallback((listener: () => void) => subscribeCart(qrToken, listener), [qrToken]);
  const stored = useSyncExternalStore(subscribe, () => readCart(qrToken), serverCart);
  const cart = useMemo(() => restoreCart(stored.lines, index), [stored.lines, index]);

  const access = snapshot.access;
  const joined = access.kind === "joined";
  const canOrder = access.kind === "joined" && access.canOrder;

  // Live data ----------------------------------------------------------------
  const refetch = useCallback(async () => {
    try {
      const response = await fetch(`/r/${slug}/t/${qrToken}/live`, { cache: "no-store" });
      if (!response.ok) throw new Error(`live ${response.status}`);
      setSnapshot((await response.json()) as GuestSnapshot);
      setRefreshFailed(false);
    } catch {
      setRefreshFailed(true);
    }
  }, [slug, qrToken]);

  const { status: liveStatus } = useLiveSync([snapshot.topics.menu, snapshot.topics.session], refetch);

  // waiter_approval: get gf_guest on load, so every guest at the table sees the
  // shared orders and can call the waiter before ordering.
  const lastJoinAttempt = useRef(0);
  useEffect(() => {
    if (access.kind !== "joinable") return;
    const now = Date.now();
    if (now - lastJoinAttempt.current < JOIN_RETRY_MS) return;
    lastJoinAttempt.current = now;
    joinTableAction(slug, qrToken)
      .then((result) => {
        if (result.ok) void refetch();
      })
      .catch(() => {
        // Next poll shows "joinable" again; a new attempt follows after JOIN_RETRY_MS.
      });
  }, [access.kind, slug, qrToken, refetch]);

  // Cart ------------------------------------------------------------------------
  const saveCart = useCallback(
    (lines: CartLine[]) => {
      // Any change to the cart is a new intent: drop the pending idempotency key.
      writeCart(qrToken, { lines, pendingKey: null });
      setSubmit({ kind: "idle" });
    },
    [qrToken],
  );

  const toggles = coursingToggles(cart, index, snapshot.table?.hasPendingStarter ?? false);

  function handleAdd(line: NewCartLine) {
    saveCart(addLine(cart, line, newIdempotencyKey()));
    setOpenItemId(null);
  }

  async function handleSubmit() {
    if (submit.kind === "submitting" || cart.length === 0) return;
    const key = stored.pendingKey ?? newIdempotencyKey();
    writeCart(qrToken, { lines: cart, pendingKey: key });
    setSubmit({ kind: "submitting" });
    const input = toOrderInput(cart, key, {
      mainAfterStarter: toggles.mainAfterStarter ? mainAfterStarter : true,
      dessertNow: toggles.dessertNow ? dessertNow : false,
    });

    let result: SubmitOrderResult | null = null;
    for (let attempt = 0; attempt < SUBMIT_ATTEMPTS && result === null; attempt++) {
      try {
        result = await submitOrderAction(slug, qrToken, input);
      } catch {
        if (attempt < SUBMIT_ATTEMPTS - 1) await delay(600 * 2 ** attempt);
      }
    }

    if (result === null) {
      // The key stays: "Újraküldés" repeats the same submit, never a duplicate order.
      setSubmit({ kind: "error", code: "network" });
      return;
    }
    if (result.ok) {
      writeCart(qrToken, { lines: [], pendingKey: null });
      setSubmit({ kind: "idle" });
      setNotice({ ticketNo: result.ticketNo, status: result.status });
      setMainAfterStarter(true);
      setDessertNow(false);
      setCartTab("table");
    } else {
      setSubmit({ kind: "error", code: result.code });
    }
    void refetch();
  }

  // Service calls ------------------------------------------------------------------
  async function handleCall(reason: ServiceCallReason) {
    setCallState((state) => ({ ...state, [reason]: "sending" }));
    try {
      const result = await serviceCallAction(slug, qrToken, reason);
      if (!result.ok) throw new Error(result.code);
      setSnapshot((current) => ({
        ...current,
        openCalls: current.openCalls.includes(reason) ? current.openCalls : [...current.openCalls, reason],
      }));
      setCallState((state) => ({ ...state, [reason]: undefined }));
    } catch {
      setCallState((state) => ({ ...state, [reason]: "error" }));
    }
    void refetch();
  }

  // Language ---------------------------------------------------------------------------
  function changeLang(next: GuestLang) {
    setLang(next);
    void setGuestLanguageAction(next).catch(() => {});
  }

  // Menu view ----------------------------------------------------------------------------
  const visibleCategories = useMemo(
    () =>
      menu.categories
        .map((category) => ({ ...category, items: category.items.filter((item) => !isHiddenByFilter(item, excluded)) }))
        .filter((category) => category.items.length > 0),
    [menu, excluded],
  );
  const totalItems = menu.categories.reduce((sum, category) => sum + category.items.length, 0);
  const visibleItems = visibleCategories.reduce((sum, category) => sum + category.items.length, 0);
  const hiddenCount = totalItems - visibleItems;
  const tabs = useMemo(
    () => visibleCategories.map((category) => ({ id: category.id, name: localized(lang, category.nameHu, category.nameEn) })),
    [visibleCategories, lang],
  );

  const tableLabel = table.label ?? t.tableFallback(table.number);
  const openItem = openItemId ? (index.get(openItemId) ?? null) : null;
  const count = cartCount(cart);
  const barEntry = bottomBarEntry({
    joined,
    canOrder,
    cartCount: count,
    tableOrderCount: snapshot.table?.orders.length ?? 0,
  });
  const blockedText = access.kind === "joined" ? t.banner.paying : t.banner.askWaiter;

  function openCart(tab: CartTab) {
    setCartTab(canOrder ? tab : "table");
    setCartOpen(true);
  }

  return (
    <div lang={lang} className="surface-guest flex min-h-dvh flex-1 flex-col bg-background text-foreground">
      <GuestHeader
        restaurantName={restaurantName}
        tableLabel={tableLabel}
        lang={lang}
        onLangChange={changeLang}
        t={t}
        categories={tabs}
      />

      <main className={`mx-auto w-full max-w-[430px] flex-1 px-4 ${barEntry ? "pb-28" : "pb-8"}`}>
        <AccessBanner access={access} t={t} onEnterPin={() => setPinOpen(true)} />

        <div className="flex items-center justify-between gap-3 border-b border-border py-3">
          <Button variant="outline" className="h-11" onClick={() => setFilterOpen(true)}>
            <SlidersHorizontal strokeWidth={1.5} />
            {excluded.size > 0 ? t.allergens.filterActive(excluded.size) : t.allergens.filterButton}
          </Button>
          <LiveStatus status={liveStatus} labels={t.live} />
        </div>

        {refreshFailed && (
          <div role="alert" className="flex items-center justify-between gap-3 border-b border-border py-3 text-sm">
            <span className="text-destructive">{t.menu.loadError}</span>
            <Button variant="outline" className="h-11" onClick={() => void refetch()}>
              {t.table.retry}
            </Button>
          </div>
        )}

        {hiddenCount > 0 && visibleItems > 0 && (
          <p className="pt-3 text-sm text-muted-foreground tabular-nums">{t.menu.hiddenByFilter(hiddenCount)}</p>
        )}
        {totalItems === 0 && <p className="py-10 text-center text-muted-foreground">{t.menu.empty}</p>}
        {totalItems > 0 && visibleItems === 0 && (
          <p className="py-10 text-center text-muted-foreground">{t.menu.allEmptyByFilter}</p>
        )}

        {visibleCategories.map((category) => (
          <section
            key={category.id}
            id={categorySectionId(category.id)}
            data-category-id={category.id}
            aria-labelledby={`${categorySectionId(category.id)}-title`}
            className="scroll-mt-[132px] pt-6"
          >
            <h2
              id={`${categorySectionId(category.id)}-title`}
              className="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              {localized(lang, category.nameHu, category.nameEn)}
            </h2>
            <ul className="divide-y divide-border">
              {category.items.map((item) => (
                <MenuItemRow key={item.id} item={item} lang={lang} t={t} onOpen={setOpenItemId} />
              ))}
            </ul>
          </section>
        ))}

        <p className="border-t border-border py-6 text-xs text-muted-foreground">{t.allergens.crossContamination}</p>
      </main>

      {barEntry && (
        <div className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface">
          <div className="mx-auto flex w-full max-w-[430px] gap-2 px-4 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <Button variant="outline" className="h-12 shrink-0 px-3" onClick={() => setCallsOpen(true)}>
              <BellRing strokeWidth={1.5} />
              {t.calls.open}
            </Button>
            {barEntry.kind === "cart" ? (
              <Button className="h-12 min-w-0 flex-1 text-base tabular-nums hover:bg-primary-hover" onClick={() => openCart("cart")}>
                <span className="truncate">{t.cart.openWithCount(count, formatHuf(cartTotalHuf(cart, index)))}</span>
              </Button>
            ) : barEntry.kind === "table" ? (
              <Button variant="outline" className="h-12 min-w-0 flex-1 tabular-nums" onClick={() => openCart("table")}>
                <span className="truncate">
                  {barEntry.orderCount > 0 ? t.cart.tableWithCount(barEntry.orderCount) : t.cart.tabTable}
                </span>
              </Button>
            ) : (
              <Button variant="outline" className="h-12 min-w-0 flex-1" onClick={() => openCart("cart")}>
                <span className="truncate">{t.cart.open}</span>
              </Button>
            )}
          </div>
        </div>
      )}

      <ItemSheet
        item={openItem}
        onClose={() => setOpenItemId(null)}
        lang={lang}
        t={t}
        canOrder={canOrder}
        blockedText={access.kind === "pin_needed" ? t.banner.pinHint : blockedText}
        excluded={excluded}
        onAdd={handleAdd}
      />
      <AllergenFilterSheet
        open={filterOpen}
        onOpenChange={setFilterOpen}
        lang={lang}
        t={t}
        excluded={excluded}
        onChange={setExcluded}
      />
      {joined && (
        <>
          <CartSheet
            open={cartOpen}
            onOpenChange={setCartOpen}
            tab={canOrder ? cartTab : "table"}
            onTabChange={setCartTab}
            lang={lang}
            t={t}
            timezone={timezone}
            access={access}
            canOrder={canOrder}
            cart={cart}
            index={index}
            onQuantity={(key, quantity) => saveCart(setLineQuantity(cart, key, quantity))}
            toggles={toggles}
            mainAfterStarter={mainAfterStarter}
            onMainAfterStarter={setMainAfterStarter}
            dessertNow={dessertNow}
            onDessertNow={setDessertNow}
            submit={submit}
            onSubmit={() => void handleSubmit()}
            notice={notice}
            table={snapshot.table}
            refreshFailed={refreshFailed}
            onRetry={() => void refetch()}
          />
          <ServiceCallSheet
            open={callsOpen}
            onOpenChange={setCallsOpen}
            t={t}
            openCalls={snapshot.openCalls}
            callState={callState}
            onCall={(reason) => void handleCall(reason)}
          />
        </>
      )}
      <SessionPinDialog
        open={pinOpen && access.kind === "pin_needed"}
        onOpenChange={setPinOpen}
        t={t}
        onSubmit={async (pin) => {
          const result = await submitSessionPinAction(slug, qrToken, pin);
          if (result.ok) {
            setPinOpen(false);
            await refetch();
          }
          return result;
        }}
      />
    </div>
  );
}

function AccessBanner({
  access,
  t,
  onEnterPin,
}: {
  access: GuestSnapshot["access"];
  t: ReturnType<typeof guestDictionary>;
  onEnterPin: () => void;
}) {
  if (access.kind === "browse_only") {
    return (
      <div role="status" className="mt-4 rounded-md border border-border bg-secondary px-3 py-3 text-sm">
        <p className="font-medium">{t.banner.askWaiter}</p>
        <p className="mt-0.5 text-muted-foreground">{t.banner.browseHint}</p>
      </div>
    );
  }
  if (access.kind === "pin_needed") {
    return (
      <div className="mt-4 flex flex-col gap-3 rounded-md border border-border bg-secondary px-3 py-3 text-sm">
        <p>{t.banner.pinHint}</p>
        <Button className="h-11 self-start hover:bg-primary-hover" onClick={onEnterPin}>
          {t.banner.enterPin}
        </Button>
      </div>
    );
  }
  if (access.kind === "joined" && !access.canOrder) {
    return (
      <p role="status" className="mt-4 rounded-md border border-border bg-warning-tint px-3 py-3 text-sm text-warning">
        {t.banner.paying}
      </p>
    );
  }
  return null;
}
