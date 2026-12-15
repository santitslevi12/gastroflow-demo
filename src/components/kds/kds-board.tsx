"use client";

import { RotateCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { KdsColumnsView, type ItemHandlers } from "@/components/kds/kds-columns-view";
import { KdsHeader } from "@/components/kds/kds-header";
import { KdsHeldSection } from "@/components/kds/kds-held-section";
import { KdsOrdersView } from "@/components/kds/kds-orders-view";
import { KdsPrintTicket } from "@/components/kds/kds-print-ticket";
import { KdsSoldOutSheet } from "@/components/kds/kds-sold-out-sheet";
import type { KdsClock } from "@/components/kds/kds-timer";
import { KdsVoidDialog } from "@/components/kds/kds-void-dialog";
import { Button } from "@/components/ui/button";
import { Toaster } from "@/components/ui/sonner";
import { fireItemAction, transitionItemAction, voidItemAction } from "@/lib/actions/kds";
import { hu } from "@/lib/i18n/hu";
import { activeTicketCount, heldItems, itemsOfOrder, toColumns, toTickets } from "@/lib/kds/board";
import { createNewItemTracker, type NewItemTracker } from "@/lib/kds/new-items";
import type { KdsActionCode, KdsActionResult, KdsItem, KdsSnapshot, KdsStation, VoidReason } from "@/lib/kds/types";
import { useChime } from "@/lib/kds/use-chime";
import { useNow } from "@/lib/kds/use-now";
import { useWakeLock } from "@/lib/kds/use-wake-lock";
import { readKdsView, subscribeKdsView, writeKdsView, type KdsView } from "@/lib/kds/view-pref";
import { useLiveSync } from "@/lib/realtime/use-live-sync";

const UNDO_TOAST_MS = 5_000;
const HIGHLIGHT_MS = 2_000;

type Step = "preparing" | "ready";
const UNDO_TARGET: Record<Step, "queued" | "preparing"> = { preparing: "queued", ready: "preparing" };

/** Codes after which the board must reload (the item changed under us). */
const REFETCH_CODES: ReadonlySet<KdsActionCode> = new Set([
  "stale",
  "invalid_transition",
  "not_found",
  "order_not_active",
]);

export function KdsBoard({
  slug,
  station,
  restaurantName,
  staffName,
  adminHref,
  loginHref,
  kdsTopic,
  menuTopic,
  initial,
  initialView,
  logoutAction,
}: {
  slug: string;
  station: KdsStation;
  restaurantName: string;
  staffName: string;
  adminHref: string | null;
  loginHref: string;
  kdsTopic: string;
  menuTopic: string;
  initial: KdsSnapshot;
  /** The stored view read from the cookie on the server (no first-frame flash). */
  initialView: KdsView;
  logoutAction: () => Promise<void>;
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [offsetMs, setOffsetMs] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [highlighted, setHighlighted] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  const [voidTarget, setVoidTarget] = useState<{ items: KdsItem[]; itemId: string; key: number } | null>(null);
  const [printJob, setPrintJob] = useState<{ orderId: string; at: number } | null>(null);
  const [soldOutOpen, setSoldOutOpen] = useState(false);

  const now = useNow();
  const chime = useChime();
  const wakeLock = useWakeLock();
  const view = useSyncExternalStore(subscribeKdsView, () => readKdsView(station), () => initialView);

  const trackerRef = useRef<NewItemTracker | null>(null);
  const initialItems = useRef(initial.items);
  const chimeRef = useRef(chime.chime);
  useEffect(() => {
    chimeRef.current = chime.chime;
  }, [chime.chime]);
  const voidCounter = useRef(0);

  const goToLogin = useCallback(() => {
    window.location.assign(loginHref);
  }, [loginHref]);

  // Live data ----------------------------------------------------------------
  const announce = useCallback((items: KdsItem[]) => {
    let tracker = trackerRef.current;
    if (!tracker) {
      tracker = createNewItemTracker();
      tracker.next(initialItems.current);
      trackerRef.current = tracker;
    }
    const fresh = tracker.next(items);
    if (fresh.length === 0) return;
    chimeRef.current();
    setHighlighted((current) => new Set([...current, ...fresh]));
    setTimeout(() => {
      setHighlighted((current) => {
        const next = new Set(current);
        for (const id of fresh) next.delete(id);
        return next;
      });
    }, HIGHLIGHT_MS);
  }, []);

  const refetch = useCallback(async () => {
    try {
      const response = await fetch(`/r/${slug}/staff/${station}/live`, { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        goToLogin();
        return;
      }
      if (!response.ok) throw new Error(`live ${response.status}`);
      const next = (await response.json()) as KdsSnapshot;
      setOffsetMs(next.serverNow - Date.now());
      setSnapshot(next);
      setRefreshFailed(false);
      announce(next.items);
    } catch {
      setRefreshFailed(true);
    }
  }, [slug, station, goToLogin, announce]);

  const { status: liveStatus } = useLiveSync(kdsTopic, refetch);

  // Actions --------------------------------------------------------------------
  const setItemsBusy = useCallback((ids: string[], value: boolean) => {
    setBusy((current) => {
      const next = new Set(current);
      for (const id of ids) {
        if (value) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  }, []);

  const patchItem = useCallback((itemId: string, patch: Partial<KdsItem>) => {
    setSnapshot((current) => ({
      ...current,
      items: current.items.map((item) => (item.id === itemId ? { ...item, ...patch } : item)),
    }));
  }, []);

  const reportFailure = useCallback(
    (code: KdsActionCode) => {
      if (code === "unauthorized") {
        goToLogin();
        return;
      }
      toast.error(hu.kds.errors[code]);
      if (REFETCH_CODES.has(code)) void refetch();
    },
    [goToLogin, refetch],
  );

  const runTransitions = useCallback(
    async (items: { item: KdsItem; version: number }[], to: "queued" | "preparing" | "ready") => {
      const done: { item: KdsItem; version: number }[] = [];
      let failure: KdsActionCode | null = null;
      for (const { item, version } of items) {
        let result: KdsActionResult;
        try {
          result = await transitionItemAction(slug, station, {
            itemId: item.id,
            toStatus: to,
            expectedVersion: version,
          });
        } catch {
          failure = failure ?? "unexpected";
          continue;
        }
        if (result.ok) {
          patchItem(item.id, { itemStatus: to, version: result.version });
          done.push({ item, version: result.version });
        } else {
          failure = failure ?? result.code;
        }
      }
      return { done, failure };
    },
    [slug, station, patchItem],
  );

  const undo = useCallback(
    async (done: { item: KdsItem; version: number }[], step: Step) => {
      const ids = done.map(({ item }) => item.id);
      setItemsBusy(ids, true);
      const { failure } = await runTransitions(done, UNDO_TARGET[step]);
      setItemsBusy(ids, false);
      if (failure) reportFailure(failure);
      else toast.success(hu.kds.undo.undone, { duration: 2_000 });
      void refetch();
    },
    [runTransitions, setItemsBusy, reportFailure, refetch],
  );

  const advance = useCallback(
    async (items: KdsItem[], to: Step) => {
      const ids = items.map((item) => item.id);
      setItemsBusy(ids, true);
      const { done, failure } = await runTransitions(
        items.map((item) => ({ item, version: item.version })),
        to,
      );
      setItemsBusy(ids, false);
      if (failure) reportFailure(failure);
      if (done.length > 0) {
        const message =
          done.length === 1
            ? to === "preparing"
              ? hu.kds.undo.started(done[0].item.nameHu)
              : hu.kds.undo.readyDone(done[0].item.nameHu)
            : to === "preparing"
              ? hu.kds.undo.startedMany(done.length)
              : hu.kds.undo.readyMany(done.length);
        toast(message, {
          duration: UNDO_TOAST_MS,
          action: { label: hu.kds.undo.label, onClick: () => void undo(done, to) },
        });
      }
      void refetch();
    },
    [runTransitions, setItemsBusy, reportFailure, undo, refetch],
  );

  const fire = useCallback(
    async (item: KdsItem) => {
      setItemsBusy([item.id], true);
      trackerRef.current?.markKnown([item.id]);
      let result: KdsActionResult;
      try {
        result = await fireItemAction(slug, station, { itemId: item.id });
      } catch {
        result = { ok: false, code: "unexpected" };
      }
      setItemsBusy([item.id], false);
      if (result.ok) {
        patchItem(item.id, { courseStatus: "fired", firedAt: new Date().toISOString(), version: result.version });
        toast.success(hu.kds.undo.fired(item.nameHu), { duration: 2_000 });
      } else {
        reportFailure(result.code);
      }
      void refetch();
    },
    [slug, station, setItemsBusy, patchItem, reportFailure, refetch],
  );

  const submitVoid = useCallback(
    async (item: KdsItem, quantity: number, reason: VoidReason): Promise<string | null> => {
      let result: KdsActionResult;
      try {
        result = await voidItemAction(slug, station, {
          itemId: item.id,
          quantity,
          reason,
          expectedVersion: item.version,
        });
      } catch {
        return hu.kds.errors.network;
      }
      if (!result.ok) {
        if (result.code === "unauthorized") goToLogin();
        if (REFETCH_CODES.has(result.code)) void refetch();
        return hu.kds.errors[result.code];
      }
      setVoidTarget(null);
      toast.success(hu.kds.voidDialog.done(quantity, item.nameHu), { duration: 3_000 });
      void refetch();
      return null;
    },
    [slug, station, goToLogin, refetch],
  );

  const print = useCallback((orderId: string) => {
    const job = { orderId, at: Date.now() };
    setPrintJob(job);
    // Let React commit the ticket before the print dialog snapshots the page.
    requestAnimationFrame(() => requestAnimationFrame(() => window.print()));
  }, []);

  const handlers: ItemHandlers = useMemo(
    () => ({
      onAdvance: (items, to) => void advance(items, to),
      onVoid: (items, itemId) => {
        voidCounter.current += 1;
        setVoidTarget({ items, itemId, key: voidCounter.current });
      },
      onPrint: print,
    }),
    [advance, print],
  );

  // Derived ----------------------------------------------------------------------
  const columns = useMemo(() => toColumns(snapshot.items), [snapshot.items]);
  const tickets = useMemo(() => toTickets(snapshot.items), [snapshot.items]);
  const held = useMemo(() => heldItems(snapshot.items), [snapshot.items]);
  const ticketCount = useMemo(() => activeTicketCount(snapshot.items), [snapshot.items]);
  const clock: KdsClock = {
    now,
    offsetMs,
    warnMinutes: snapshot.warnMinutes,
    lateMinutes: snapshot.lateMinutes,
  };
  const printItems = printJob ? itemsOfOrder(snapshot.items, printJob.orderId) : [];
  const workEmpty = columns.queued.length + columns.preparing.length + columns.ready.length === 0;

  return (
    <>
      <KdsHeader
        station={station}
        restaurantName={restaurantName}
        staffName={staffName}
        adminHref={adminHref}
        ticketCount={ticketCount}
        now={now}
        liveStatus={liveStatus}
        view={view}
        onViewChange={(next) => writeKdsView(station, next)}
        chime={chime.state}
        onToggleChime={chime.toggle}
        wakeLock={wakeLock.state}
        onToggleWakeLock={wakeLock.toggle}
        onOpenSoldOut={() => setSoldOutOpen(true)}
        logoutAction={logoutAction}
      />

      {refreshFailed ? (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 border-b border-border bg-danger-tint px-4 py-2 text-base"
        >
          <span>{hu.kds.loadError}</span>
          <Button variant="outline" className="h-12 px-4 text-base" onClick={() => void refetch()}>
            <RotateCw strokeWidth={1.5} aria-hidden />
            {hu.kds.retry}
          </Button>
        </div>
      ) : null}

      <main className="flex min-h-0 flex-1 flex-col gap-4 p-4">
        {workEmpty ? (
          <p className="flex flex-1 items-center justify-center text-xl text-muted-foreground">{hu.kds.empty}</p>
        ) : view === "columns" ? (
          <KdsColumnsView columns={columns} clock={clock} highlighted={highlighted} busy={busy} handlers={handlers} />
        ) : (
          <KdsOrdersView tickets={tickets} clock={clock} highlighted={highlighted} busy={busy} handlers={handlers} />
        )}
        <KdsHeldSection items={held} busy={busy} onFire={(item) => void fire(item)} onVoid={handlers.onVoid} />
      </main>

      {voidTarget ? (
        <KdsVoidDialog
          key={voidTarget.key}
          items={voidTarget.items}
          initialItemId={voidTarget.itemId}
          onSubmit={submitVoid}
          onClose={() => setVoidTarget(null)}
        />
      ) : null}

      <KdsSoldOutSheet
        open={soldOutOpen}
        onOpenChange={setSoldOutOpen}
        slug={slug}
        station={station}
        menuTopic={menuTopic}
        onUnauthorized={goToLogin}
      />

      {printJob && printItems.length > 0 ? (
        <KdsPrintTicket station={station} items={printItems} printedAt={printJob.at} />
      ) : null}

      <Toaster
        theme="dark"
        position="bottom-center"
        toastOptions={{ classNames: { toast: "cn-toast", actionButton: "!h-12 !px-4 !text-base" } }}
      />
    </>
  );
}
