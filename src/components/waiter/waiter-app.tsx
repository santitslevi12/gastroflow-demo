"use client";

import { Bell, BellOff, RotateCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { LiveStatus } from "@/components/ui/live-status";
import { Toaster } from "@/components/ui/sonner";
import { CheckoutDialog } from "@/components/waiter/waiter-checkout";
import { CloseTableDialog, OpenTableDialog, RejectOrderDialog, TransferDialog } from "@/components/waiter/waiter-dialogs";
import { PaymentsList, RefundDialog } from "@/components/waiter/waiter-payments";
import { NotificationDrawer, NotificationStrip } from "@/components/waiter/waiter-notifications";
import { WaiterPosSheet } from "@/components/waiter/waiter-pos-sheet";
import { TableGrid } from "@/components/waiter/waiter-table-grid";
import { TableWorkspace } from "@/components/waiter/waiter-workspace";
import {
  approveOrderAction,
  closeTableAction,
  fireCourseAction,
  openTableAction,
  rejectOrderAction,
  resolveServiceCallAction,
  setQrOrderingAction,
  setServedAction,
  transferTableAction,
} from "@/lib/actions/waiter";
import { refundPaymentAction } from "@/lib/actions/payments";
import type { GuestMenu } from "@/lib/guest/types";
import { hu } from "@/lib/i18n/hu";
import { useChime } from "@/lib/kds/use-chime";
import { useNow } from "@/lib/kds/use-now";
import { useLiveSync } from "@/lib/realtime/use-live-sync";
import { ALL_ZONES, createNotificationTracker, notificationCounts, notificationKeys } from "@/lib/waiter/board";
import type {
  RefundReason,
  RejectReason,
  WaiterActionCode,
  WaiterFailure,
  WaiterSnapshot,
  WaiterTable,
  WorkspaceItem,
  WorkspacePayment,
} from "@/lib/waiter/types";

const t = hu.waiter;
const UNDO_TOAST_MS = 5_000;

/** Codes after which the board must reload (the data changed under us). */
const REFETCH_CODES: ReadonlySet<WaiterActionCode> = new Set([
  "not_found",
  "session_not_open",
  "order_not_pending",
  "not_held",
  "table_occupied",
  "pending_orders",
  "stale",
  "invalid_transition",
  "nothing_to_pay",
  "overpay",
  "payment_mismatch",
  "already_refunded",
  "open_balance",
]);

type Dialog =
  | { kind: "open"; table: WaiterTable }
  | { kind: "reject"; orderId: string; ticketNo: number }
  | { kind: "transfer" }
  | { kind: "close" }
  | { kind: "pay" }
  | { kind: "refund"; payment: WorkspacePayment }
  | null;

export function WaiterApp({
  slug,
  loginHref,
  topics,
  initial,
  menu,
  popularItemIds,
}: {
  slug: string;
  loginHref: string;
  topics: string[];
  initial: WaiterSnapshot;
  menu: GuestMenu;
  popularItemIds: string[];
}) {
  const [snapshot, setSnapshot] = useState(initial);
  const [offsetMs, setOffsetMs] = useState(0);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [selectedSessionId, setSelectedSessionId] = useState<string | null>(null);
  const [workspaceLoading, setWorkspaceLoading] = useState(false);
  const [zone, setZone] = useState(ALL_ZONES);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [posOpen, setPosOpen] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [busy, setBusy] = useState(false);

  const now = useNow();
  const chime = useChime();
  const selectedRef = useRef<string | null>(null);
  const trackerRef = useRef<ReturnType<typeof createNotificationTracker> | null>(null);
  const chimeRef = useRef(chime.chime);
  useEffect(() => {
    chimeRef.current = chime.chime;
  }, [chime.chime]);

  const goToLogin = useCallback(() => {
    window.location.assign(loginHref);
  }, [loginHref]);

  // Live data ------------------------------------------------------------------
  const announce = useCallback((next: WaiterSnapshot) => {
    let tracker = trackerRef.current;
    if (!tracker) {
      tracker = createNotificationTracker();
      tracker.next(notificationKeys(initial.board));
      trackerRef.current = tracker;
    }
    if (tracker.next(notificationKeys(next.board)).length > 0) chimeRef.current();
  }, [initial.board]);

  const refetch = useCallback(async () => {
    const sessionId = selectedRef.current;
    try {
      const query = sessionId ? `?session=${encodeURIComponent(sessionId)}` : "";
      const response = await fetch(`/r/${slug}/staff/waiter/live${query}`, { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        goToLogin();
        return;
      }
      if (!response.ok) throw new Error(`live ${response.status}`);
      const next = (await response.json()) as WaiterSnapshot;
      // A selection change while this request was in flight wins.
      if (selectedRef.current !== sessionId) return;
      setOffsetMs(next.board.serverNow - Date.now());
      setSnapshot(next);
      setRefreshFailed(false);
      announce(next);
    } catch {
      setRefreshFailed(true);
    } finally {
      if (selectedRef.current === sessionId) setWorkspaceLoading(false);
    }
  }, [slug, goToLogin, announce]);

  const { status: liveStatus } = useLiveSync(topics, refetch);

  const select = useCallback(
    (sessionId: string | null) => {
      selectedRef.current = sessionId;
      setSelectedSessionId(sessionId);
      setWorkspaceLoading(sessionId !== null);
      setSnapshot((current) => ({ ...current, workspace: null }));
      if (sessionId) void refetch();
    },
    [refetch],
  );

  // Actions --------------------------------------------------------------------
  const fail = useCallback(
    (result: WaiterFailure) => {
      if (result.code === "unauthorized") {
        goToLogin();
        return;
      }
      toast.error(t.errors[result.code]);
      if (REFETCH_CODES.has(result.code)) void refetch();
    },
    [goToLogin, refetch],
  );

  /** Runs one action; returns the success result or null (failure already reported). */
  const run = useCallback(
    async <R extends { ok: boolean }>(action: () => Promise<R>): Promise<Extract<R, { ok: true }> | null> => {
      setBusy(true);
      try {
        const result = await action();
        if (!result.ok) {
          fail(result as unknown as WaiterFailure);
          return null;
        }
        return result as Extract<R, { ok: true }>;
      } catch {
        toast.error(t.errors.network);
        return null;
      } finally {
        setBusy(false);
      }
    },
    [fail],
  );

  const workspace = snapshot.workspace;
  const board = snapshot.board;
  const counts = notificationCounts(board);
  const serverNow = now === 0 ? 0 : now + offsetMs;

  const openTable = useCallback(
    async (table: WaiterTable, qrOrderingEnabled: boolean) => {
      const result = await run(() => openTableAction(slug, { tableId: table.id, qrOrderingEnabled }));
      setDialog(null);
      if (!result) return;
      toast.success(result.created ? t.openDialog.opened(table.label) : t.openDialog.alreadyOpen);
      select(result.tableSessionId);
    },
    [run, slug, select],
  );

  const approve = useCallback(
    async (orderId: string) => {
      const result = await run(() => approveOrderAction(slug, { orderId }));
      if (result) toast.success(t.approved(result.ticketNo));
      void refetch();
    },
    [run, slug, refetch],
  );

  const reject = useCallback(
    async (orderId: string, reason: RejectReason) => {
      const result = await run(() => rejectOrderAction(slug, { orderId, reason }));
      setDialog(null);
      if (result) toast.success(t.reject.done(result.ticketNo));
      void refetch();
    },
    [run, slug, refetch],
  );

  const resolveCall = useCallback(
    async (serviceCallId: string) => {
      await run(() => resolveServiceCallAction(slug, { serviceCallId }));
      void refetch();
    },
    [run, slug, refetch],
  );

  const setServed = useCallback(
    async (item: { itemId: string; nameHu: string; version: number }) => {
      const result = await run(() =>
        setServedAction(slug, { itemId: item.itemId, served: true, expectedVersion: item.version }),
      );
      void refetch();
      if (!result) return;
      toast.success(t.workspace.servedToast(item.nameHu), {
        duration: UNDO_TOAST_MS,
        action: {
          label: t.workspace.undo,
          onClick: () => {
            void run(() =>
              setServedAction(slug, { itemId: item.itemId, served: false, expectedVersion: result.version }),
            ).then((undone) => {
              if (undone) toast.success(t.workspace.undone, { duration: 2_000 });
              void refetch();
            });
          },
        },
      });
    },
    [run, slug, refetch],
  );

  const toggleQr = useCallback(
    async (enabled: boolean) => {
      if (!workspace) return;
      const result = await run(() => setQrOrderingAction(slug, { tableSessionId: workspace.sessionId, enabled }));
      if (result) toast.success(result.enabled ? t.workspace.qrOn : t.workspace.qrOff);
      void refetch();
    },
    [run, slug, workspace, refetch],
  );

  const fireCourse = useCallback(
    async (course: "main" | "dessert") => {
      if (!workspace) return;
      const result = await run(() => fireCourseAction(slug, { tableSessionId: workspace.sessionId, course }));
      if (result) toast.success(t.workspace.fired(result.firedCount));
      void refetch();
    },
    [run, slug, workspace, refetch],
  );

  const transfer = useCallback(
    async (target: WaiterTable) => {
      if (!workspace) return;
      const result = await run(() =>
        transferTableAction(slug, { tableSessionId: workspace.sessionId, toTableId: target.id }),
      );
      setDialog(null);
      if (result) {
        toast.success(t.transfer.done(target.label));
        if (result.qrOrderingEnabled) toast.warning(t.transfer.qrReminder, { duration: 10_000 });
      }
      void refetch();
    },
    [run, slug, workspace, refetch],
  );

  const close = useCallback(async () => {
    if (!workspace) return;
    const label = workspace.tableLabel;
    const result = await run(() => closeTableAction(slug, { tableSessionId: workspace.sessionId }));
    setDialog(null);
    if (result) {
      toast.success(t.closeDialog.done(label));
      if (result.qrOrderingEnabled) toast.warning(t.closeDialog.qrReminder, { duration: 10_000 });
      select(null);
    }
    void refetch();
  }, [run, slug, workspace, refetch, select]);

  const refund = useCallback(
    async (paymentId: string, reason: RefundReason) => {
      const result = await run(() => refundPaymentAction(slug, { paymentId, reason }));
      setDialog(null);
      if (result) toast.success(t.payments.refundDone);
      void refetch();
    },
    [run, slug, refetch],
  );

  const onPaid = useCallback(
    (message: string) => {
      toast.success(message);
      void refetch();
    },
    [refetch],
  );

  const onTable = useCallback(
    (table: WaiterTable) => {
      if (table.session) select(table.session.id);
      else setDialog({ kind: "open", table });
    },
    [select],
  );

  const onReadyServed = useCallback(
    (item: WorkspaceItem) => void setServed({ itemId: item.id, nameHu: item.nameHu, version: item.version }),
    [setServed],
  );

  const selectedTableId = workspace?.tableId ?? null;
  const showWorkspace = selectedSessionId !== null;
  const tables = useMemo(() => board.tables, [board.tables]);

  return (
    <div className="flex flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <LiveStatus status={liveStatus} labels={t.live} />
        <Button
          variant="outline"
          className="h-11 px-3"
          aria-pressed={chime.state === "on"}
          onClick={chime.toggle}
          disabled={chime.state === "unsupported"}
        >
          {chime.state === "on" ? <Bell strokeWidth={1.5} aria-hidden /> : <BellOff strokeWidth={1.5} aria-hidden />}
          {chime.state === "on" ? t.sound.enabled : chime.state === "unsupported" ? t.sound.unsupported : t.sound.enable}
        </Button>
      </div>

      {refreshFailed && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-md border border-warning bg-warning-tint px-3 py-2 text-sm">
          <span>{t.loadError}</span>
          <Button variant="outline" className="h-11 px-3" onClick={() => void refetch()}>
            <RotateCw strokeWidth={1.5} aria-hidden />
            {t.retry}
          </Button>
        </div>
      )}

      <NotificationStrip counts={counts} onOpen={() => setDrawerOpen(true)} />

      <div className="grid flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(360px,440px)]">
        <section aria-label={t.grid.label} className={showWorkspace ? "hidden lg:block" : undefined}>
          <TableGrid
            tables={tables}
            zones={board.zones}
            zone={zone}
            onZone={setZone}
            selectedTableId={selectedTableId}
            serverNow={serverNow}
            onTable={onTable}
          />
        </section>

        <section className={showWorkspace ? undefined : "hidden lg:block"}>
          <TableWorkspace
            workspace={workspace}
            selected={showWorkspace}
            loading={workspaceLoading}
            busy={busy}
            serverNow={serverNow}
            onBack={() => select(null)}
            onToggleQr={(enabled) => void toggleQr(enabled)}
            onFire={(course) => void fireCourse(course)}
            onServed={onReadyServed}
            onApprove={(orderId) => void approve(orderId)}
            onReject={(orderId, ticketNo) => setDialog({ kind: "reject", orderId, ticketNo })}
            onTransfer={() => setDialog({ kind: "transfer" })}
            onClose={() => setDialog({ kind: "close" })}
            onNewItem={() => setPosOpen(true)}
            onPay={() => setDialog({ kind: "pay" })}
            payments={
              workspace && (
                <PaymentsList
                  slug={slug}
                  payments={workspace.payments}
                  busy={busy}
                  onRefund={(payment) => setDialog({ kind: "refund", payment })}
                />
              )
            }
          />
        </section>
      </div>

      <NotificationDrawer
        open={drawerOpen}
        onOpenChange={setDrawerOpen}
        board={board}
        busy={busy}
        onResolve={(id) => void resolveCall(id)}
        onApprove={(orderId) => void approve(orderId)}
        onReject={(orderId, ticketNo) => setDialog({ kind: "reject", orderId, ticketNo })}
        onServed={(note) => void setServed({ itemId: note.itemId, nameHu: note.nameHu, version: note.version })}
        onOpenTable={(sessionId) => {
          setDrawerOpen(false);
          select(sessionId);
        }}
      />

      {dialog?.kind === "open" && (
        <OpenTableDialog
          table={dialog.table}
          busy={busy}
          onCancel={() => setDialog(null)}
          onChoose={(qr) => void openTable(dialog.table, qr)}
        />
      )}
      {dialog?.kind === "reject" && (
        <RejectOrderDialog
          ticketNo={dialog.ticketNo}
          busy={busy}
          onCancel={() => setDialog(null)}
          onSubmit={(reason) => void reject(dialog.orderId, reason)}
        />
      )}
      {dialog?.kind === "transfer" && workspace && (
        <TransferDialog
          workspace={workspace}
          tables={tables}
          busy={busy}
          onCancel={() => setDialog(null)}
          onChoose={(target) => void transfer(target)}
        />
      )}
      {dialog?.kind === "close" && workspace && (
        <CloseTableDialog
          workspace={workspace}
          busy={busy}
          onCancel={() => setDialog(null)}
          onConfirm={() => void close()}
        />
      )}

      {dialog?.kind === "pay" && workspace && (
        <CheckoutDialog
          key={`checkout-${workspace.sessionId}`}
          slug={slug}
          workspace={workspace}
          onDismiss={() => setDialog(null)}
          onPaid={onPaid}
          onCloseTable={() => setDialog({ kind: "close" })}
          onUnauthorized={goToLogin}
        />
      )}
      {dialog?.kind === "refund" && (
        <RefundDialog
          payment={dialog.payment}
          busy={busy}
          onCancel={() => setDialog(null)}
          onSubmit={(reason) => void refund(dialog.payment.id, reason)}
        />
      )}

      {workspace && (
        <WaiterPosSheet
          key={workspace.sessionId}
          open={posOpen}
          onOpenChange={setPosOpen}
          slug={slug}
          workspace={workspace}
          menu={menu}
          availability={snapshot.availability}
          popularItemIds={popularItemIds}
          onSubmitted={() => void refetch()}
          onUnauthorized={goToLogin}
        />
      )}

      <Toaster position="top-center" />
    </div>
  );
}
