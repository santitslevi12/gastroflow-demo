"use client";

import { FileText, Minus, Plus, RotateCw } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { cn } from "cn";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { handoverHref } from "@/components/waiter/waiter-payments";
import { createPaymentAction, getPaymentQuoteAction } from "@/lib/actions/payments";
import { hu } from "@/lib/i18n/hu";
import {
  MAX_SPLIT_PAYERS,
  MAX_TIP_HUF,
  MIN_SPLIT_PAYERS,
  maxItemizedQuantity,
  PAYMENT_METHODS,
  type PaymentMethod,
  type PaymentQuote,
  type QuoteSelection,
} from "@/lib/money/calculator";
import { formatHuf, formatHufDelta, formatPct } from "@/lib/money/format";
import type { WaiterActionCode, WaiterWorkspace, WorkspaceItem } from "@/lib/waiter/types";

const t = hu.waiter;
const c = t.checkout;
const QUOTE_DEBOUNCE_MS = 250;

type Mode = "full" | "items" | "equal";

interface EqualState {
  itemIds: string[];
  payers: number;
  payerIndex: number;
  /** Fixed after the first payer paid; null while payer 1 is next. */
  baseTotalHuf: number | null;
}

type QuoteState =
  | { key: string; status: "ok"; quote: PaymentQuote }
  | { key: string; status: "error"; code: WaiterActionCode | "network" };

interface PaidState {
  paymentId: string;
  totalHuf: number;
  sessionOpenHuf: number;
}

function payableItems(workspace: WaiterWorkspace): WorkspaceItem[] {
  return workspace.items.filter((item) => item.orderStatus === "active" && item.openHuf > 0);
}

export function CheckoutDialog({
  slug,
  workspace,
  onDismiss,
  onPaid,
  onCloseTable,
  onUnauthorized,
}: {
  slug: string;
  workspace: WaiterWorkspace;
  onDismiss: () => void;
  onPaid: (message: string) => void;
  onCloseTable: () => void;
  onUnauthorized: () => void;
}) {
  const items = useMemo(() => payableItems(workspace), [workspace]);
  const [mode, setMode] = useState<Mode>("full");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [equal, setEqual] = useState<EqualState>({ itemIds: [], payers: 2, payerIndex: 1, baseTotalHuf: null });
  const [feeWaived, setFeeWaived] = useState(false);
  const [tipText, setTipText] = useState("");
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [quoteState, setQuoteState] = useState<QuoteState | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [paid, setPaid] = useState<PaidState | null>(null);
  const idempotency = useRef<{ key: string; requestKey: string } | null>(null);

  const tipHuf = Math.min(MAX_TIP_HUF, Number.parseInt(tipText || "0", 10) || 0);
  const openById = useMemo(() => new Map(items.map((item) => [item.id, item.openHuf])), [items]);
  const selectedEqualOpen = equal.itemIds.reduce((acc, id) => acc + (openById.get(id) ?? 0), 0);

  const selection: QuoteSelection | null = useMemo(() => {
    if (mode === "full") return { mode: "full" };
    if (mode === "items") {
      const lines = Object.entries(quantities)
        .filter(([, quantity]) => quantity > 0)
        .map(([itemId, quantity]) => ({ itemId, quantity }));
      return lines.length > 0 ? { mode: "items", lines } : null;
    }
    if (equal.itemIds.length === 0) return null;
    const baseTotalHuf = equal.baseTotalHuf ?? selectedEqualOpen;
    if (baseTotalHuf <= 0) return null;
    return {
      mode: "equal",
      itemIds: equal.itemIds,
      payers: equal.payers,
      payerIndex: equal.payerIndex,
      baseTotalHuf,
    };
  }, [mode, quantities, equal, selectedEqualOpen]);

  // The quote preview uses "card" until a method is chosen (no rounding).
  const request = useMemo(
    () =>
      selection && {
        tableSessionId: workspace.sessionId,
        selection,
        method: method ?? "card",
        feeWaived,
        tipHuf,
      },
    [selection, workspace.sessionId, method, feeWaived, tipHuf],
  );
  // The workspace open amount is part of the key, so every live update re-quotes.
  const requestKey = request ? JSON.stringify([request, workspace.openHuf, retryTick]) : null;

  useEffect(() => {
    if (!request || !requestKey || paid) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      getPaymentQuoteAction(slug, request)
        .then((result) => {
          if (cancelled) return;
          if (!result.ok && result.code === "unauthorized") {
            onUnauthorized();
            return;
          }
          setQuoteState(
            result.ok
              ? { key: requestKey, status: "ok", quote: result.quote }
              : { key: requestKey, status: "error", code: result.code },
          );
        })
        .catch(() => {
          if (!cancelled) setQuoteState({ key: requestKey, status: "error", code: "network" });
        });
    }, QUOTE_DEBOUNCE_MS);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [slug, request, requestKey, paid, onUnauthorized]);

  const current = quoteState && quoteState.key === requestKey ? quoteState : null;
  const quote = current?.status === "ok" ? current.quote : null;
  const calculating = request !== null && current === null;

  const resetEqual = (patch: Partial<EqualState>) =>
    setEqual((state) => ({ ...state, ...patch, payerIndex: 1, baseTotalHuf: null }));

  const confirm = async () => {
    if (!request || !requestKey || !quote || !method) return;
    if (idempotency.current?.requestKey !== requestKey) {
      idempotency.current = { key: crypto.randomUUID(), requestKey };
    }
    setSubmitting(true);
    setSubmitError(null);
    try {
      const result = await createPaymentAction(slug, {
        ...request,
        method,
        idempotencyKey: idempotency.current.key,
        expectedTotalHuf: quote.totalHuf,
      });
      if (!result.ok) {
        if (result.code === "unauthorized") {
          onUnauthorized();
          return;
        }
        idempotency.current = null;
        setSubmitError(t.errors[result.code]);
        setRetryTick((tick) => tick + 1);
        return;
      }
      idempotency.current = null;
      if (mode === "equal") {
        setEqual((state) =>
          state.payerIndex >= state.payers
            ? { itemIds: [], payers: state.payers, payerIndex: 1, baseTotalHuf: null }
            : { ...state, payerIndex: state.payerIndex + 1, baseTotalHuf: state.baseTotalHuf ?? selectedEqualOpen },
        );
      }
      setQuantities({});
      setTipText("");
      setPaid({ paymentId: result.paymentId, totalHuf: result.totalHuf, sessionOpenHuf: result.sessionOpenHuf });
      onPaid(c.recorded(formatHuf(result.totalHuf)));
    } catch {
      setSubmitError(t.errors.network);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submitting) onDismiss();
      }}
    >
      <DialogContent
        className="surface-staff flex max-h-[92dvh] flex-col gap-0 overflow-hidden bg-surface p-0 sm:max-w-xl"
        closeLabel={c.cancel}
      >
        <DialogHeader className="border-b border-border p-4">
          <DialogTitle>{c.title(workspace.tableLabel)}</DialogTitle>
          <DialogDescription className="tabular-nums">{c.remaining(formatHuf(workspace.openHuf))}</DialogDescription>
        </DialogHeader>

        {paid ? (
          <PaidPanel
            slug={slug}
            paid={paid}
            equal={mode === "equal" ? equal : null}
            onNext={() => setPaid(null)}
            onCloseTable={onCloseTable}
            onDismiss={onDismiss}
          />
        ) : (
          <>
            <div className="flex-1 overflow-y-auto">
              <Tabs value={mode} onValueChange={(value) => setMode(value as Mode)} className="border-b border-border p-4">
                <TabsList className="w-full group-data-horizontal/tabs:h-12">
                  {(["full", "items", "equal"] as const).map((value) => (
                    <TabsTrigger key={value} value={value} className="h-11">
                      {c.modes[value]}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <p className="text-sm text-muted-foreground">
                  {mode === "full" ? c.fullHint : mode === "items" ? c.itemsHint : c.equalHint}
                </p>
              </Tabs>

              {mode === "items" && (
                <ItemSteppers
                  items={items}
                  quantities={quantities}
                  onChange={(itemId, quantity) => setQuantities((state) => ({ ...state, [itemId]: quantity }))}
                />
              )}
              {mode === "equal" && (
                <EqualSplit
                  items={items}
                  equal={equal}
                  selectedOpen={selectedEqualOpen}
                  shareHuf={quote?.split?.shareHuf ?? null}
                  onToggle={(itemId) =>
                    resetEqual({
                      itemIds: equal.itemIds.includes(itemId)
                        ? equal.itemIds.filter((id) => id !== itemId)
                        : [...equal.itemIds, itemId],
                    })
                  }
                  onSelectAll={() => resetEqual({ itemIds: items.map((item) => item.id) })}
                  onPayers={(payers) => resetEqual({ payers })}
                  onRestart={() => resetEqual({})}
                />
              )}

              <div className="flex flex-col gap-3 border-b border-border p-4">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="fee-waived" className="min-h-11 flex-1 text-sm">
                    {c.serviceFee} · {c.waive}
                  </Label>
                  <Switch id="fee-waived" checked={feeWaived} onCheckedChange={setFeeWaived} />
                </div>
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="tip" className="text-sm">
                    {c.tip}
                  </Label>
                  <Input
                    id="tip"
                    inputMode="numeric"
                    autoComplete="off"
                    placeholder={c.tipPlaceholder}
                    value={tipText}
                    onChange={(event) => setTipText(event.target.value.replace(/\D/g, "").slice(0, 6))}
                    className="h-11 w-32 text-right tabular-nums"
                  />
                </div>
                <fieldset>
                  <legend className="mb-2 text-sm font-medium">{c.method}</legend>
                  <div className="grid grid-cols-3 gap-2">
                    {PAYMENT_METHODS.map((value) => (
                      <Button
                        key={value}
                        type="button"
                        variant="outline"
                        aria-pressed={method === value}
                        className={cn("h-12", method === value && "border-primary font-semibold ring-2 ring-primary")}
                        onClick={() => setMethod(value)}
                      >
                        {t.methods[value]}
                      </Button>
                    ))}
                  </div>
                </fieldset>
              </div>

              <Totals quote={quote} calculating={calculating} error={current?.status === "error" ? current.code : null} onRetry={() => setRetryTick((tick) => tick + 1)} hasSelection={request !== null} />
            </div>

            <div className="flex flex-col gap-2 border-t border-border p-4">
              {submitError && (
                <p role="alert" className="text-sm text-danger">
                  {submitError}
                </p>
              )}
              <Button
                className="h-12 text-base tabular-nums"
                disabled={!quote || !method || submitting || calculating}
                onClick={() => void confirm()}
              >
                {submitting ? c.confirming : quote && method ? c.confirm(formatHuf(quote.totalHuf)) : c.method}
              </Button>
            </div>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ItemSteppers({
  items,
  quantities,
  onChange,
}: {
  items: WorkspaceItem[];
  quantities: Record<string, number>;
  onChange: (itemId: string, quantity: number) => void;
}) {
  return (
    <ul className="border-b border-border">
      {items.map((item) => {
        const max = maxItemizedQuantity(item.unitPriceHuf, item.openHuf);
        const quantity = Math.min(quantities[item.id] ?? 0, max);
        return (
          <li key={item.id} className="flex items-center gap-3 px-4 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-sm">
                <span className="tabular-nums">{item.quantity} ×</span> {item.nameHu}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">{c.openLine(formatHuf(item.openHuf))}</p>
            </div>
            <div className="flex items-center gap-1">
              <Button
                variant="outline"
                size="icon"
                className="size-11"
                aria-label={`${c.decrease}: ${item.nameHu}`}
                disabled={quantity === 0}
                onClick={() => onChange(item.id, quantity - 1)}
              >
                <Minus strokeWidth={1.5} aria-hidden />
              </Button>
              <span className="w-8 text-center font-mono tabular-nums" aria-live="polite">
                {quantity}
              </span>
              <Button
                variant="outline"
                size="icon"
                className="size-11"
                aria-label={`${c.increase}: ${item.nameHu}`}
                disabled={quantity >= max}
                onClick={() => onChange(item.id, quantity + 1)}
              >
                <Plus strokeWidth={1.5} aria-hidden />
              </Button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function EqualSplit({
  items,
  equal,
  selectedOpen,
  shareHuf,
  onToggle,
  onSelectAll,
  onPayers,
  onRestart,
}: {
  items: WorkspaceItem[];
  equal: EqualState;
  selectedOpen: number;
  shareHuf: number | null;
  onToggle: (itemId: string) => void;
  onSelectAll: () => void;
  onPayers: (payers: number) => void;
  onRestart: () => void;
}) {
  const started = equal.baseTotalHuf !== null;
  const base = equal.baseTotalHuf ?? selectedOpen;
  return (
    <div className="flex flex-col gap-3 border-b border-border p-4">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{c.modes.equal}</span>
        {started ? (
          <Button variant="outline" className="h-11 px-3" onClick={onRestart}>
            <RotateCw strokeWidth={1.5} aria-hidden />
            {c.restartSplit}
          </Button>
        ) : (
          <Button variant="outline" className="h-11 px-3" onClick={onSelectAll}>
            {c.selectAll}
          </Button>
        )}
      </div>
      <ul className="flex flex-col">
        {items.map((item) => {
          const checked = equal.itemIds.includes(item.id);
          return (
            <li key={item.id}>
              <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm">
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={checked}
                  disabled={started}
                  onChange={() => onToggle(item.id)}
                />
                <span className="min-w-0 flex-1">
                  <span className="tabular-nums">{item.quantity} ×</span> {item.nameHu}
                </span>
                <span className="tabular-nums text-muted-foreground">{formatHuf(item.openHuf)}</span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-medium" id="payers-label">
          {c.payers}
        </span>
        <div className="flex items-center gap-1" role="group" aria-labelledby="payers-label">
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={c.decrease}
            disabled={started || equal.payers <= MIN_SPLIT_PAYERS}
            onClick={() => onPayers(equal.payers - 1)}
          >
            <Minus strokeWidth={1.5} aria-hidden />
          </Button>
          <span className="w-8 text-center font-mono tabular-nums">{equal.payers}</span>
          <Button
            variant="outline"
            size="icon"
            className="size-11"
            aria-label={c.increase}
            disabled={started || equal.payers >= MAX_SPLIT_PAYERS}
            onClick={() => onPayers(equal.payers + 1)}
          >
            <Plus strokeWidth={1.5} aria-hidden />
          </Button>
        </div>
      </div>
      {equal.itemIds.length > 0 && (
        <dl className="grid grid-cols-2 gap-2 rounded-md bg-muted px-3 py-2 text-sm">
          <dt className="text-muted-foreground">{c.splitBase(formatHuf(base))}</dt>
          <dd className="text-right font-medium tabular-nums">
            {c.payerProgress(equal.payerIndex, equal.payers)} · {c.payersLeft(equal.payers - equal.payerIndex)}
          </dd>
          {shareHuf !== null && (
            <>
              <dt className="text-muted-foreground">{c.shareLabel}</dt>
              <dd className="text-right font-semibold tabular-nums">{formatHuf(shareHuf)}</dd>
            </>
          )}
        </dl>
      )}
    </div>
  );
}

function Totals({
  quote,
  calculating,
  error,
  hasSelection,
  onRetry,
}: {
  quote: PaymentQuote | null;
  calculating: boolean;
  error: WaiterActionCode | "network" | null;
  hasSelection: boolean;
  onRetry: () => void;
}) {
  if (!hasSelection) return <p className="p-4 text-sm text-muted-foreground">{c.pickSomething}</p>;
  if (error) {
    return (
      <div role="alert" className="flex items-center justify-between gap-3 p-4 text-sm">
        <span>{error === "network" ? t.errors.network : t.errors[error]}</span>
        <Button variant="outline" className="h-11 px-3" onClick={onRetry}>
          <RotateCw strokeWidth={1.5} aria-hidden />
          {c.retry}
        </Button>
      </div>
    );
  }
  if (!quote) {
    return (
      <p className="p-4 text-sm text-muted-foreground" aria-busy={calculating}>
        {c.calculating}
      </p>
    );
  }
  const rows: { label: string; value: string; strong?: boolean }[] = [
    { label: c.itemsGross, value: formatHuf(quote.itemsGrossHuf) },
    {
      label: quote.feeBasisPoints > 0 ? c.serviceFeePct(formatPct(quote.feeBasisPoints)) : c.serviceFee,
      value: formatHuf(quote.serviceFeeHuf),
    },
  ];
  if (quote.tipHuf > 0) rows.push({ label: c.tip, value: formatHuf(quote.tipHuf) });
  if (quote.method === "cash") rows.push({ label: c.rounding, value: formatHufDelta(quote.roundingHuf) || formatHuf(0) });
  return (
    <div className={cn("flex flex-col gap-1 p-4 text-sm", calculating && "opacity-60")} aria-busy={calculating}>
      <dl className="flex flex-col gap-1">
        {rows.map((row) => (
          <div key={row.label} className="flex justify-between gap-3">
            <dt className="text-muted-foreground">{row.label}</dt>
            <dd className="tabular-nums">{row.value}</dd>
          </div>
        ))}
        <div className="mt-1 flex justify-between gap-3 border-t border-border pt-2 text-base font-semibold">
          <dt>{c.total}</dt>
          <dd className="tabular-nums">{formatHuf(quote.totalHuf)}</dd>
        </div>
      </dl>
      <p className="mt-2 text-xs text-muted-foreground tabular-nums">{c.remainingAfter(formatHuf(quote.remainingAfterHuf))}</p>
    </div>
  );
}

function PaidPanel({
  slug,
  paid,
  equal,
  onNext,
  onCloseTable,
  onDismiss,
}: {
  slug: string;
  paid: PaidState;
  equal: EqualState | null;
  onNext: () => void;
  onCloseTable: () => void;
  onDismiss: () => void;
}) {
  const settled = paid.sessionOpenHuf === 0;
  return (
    <div className="flex flex-col gap-4 p-4">
      <div role="status" className="flex flex-col gap-1">
        <p className="text-base font-semibold tabular-nums">{c.recorded(formatHuf(paid.totalHuf))}</p>
        <p className="text-sm text-muted-foreground tabular-nums">
          {settled ? c.allPaid : c.remainingAfter(formatHuf(paid.sessionOpenHuf))}
        </p>
        {equal && equal.itemIds.length > 0 && !settled && (
          <p className="text-sm tabular-nums">
            {c.payerProgress(equal.payerIndex, equal.payers)} · {c.payersLeft(equal.payers - equal.payerIndex)}
          </p>
        )}
      </div>
      <Button asChild variant="outline" className="h-11">
        <Link href={handoverHref(slug, paid.paymentId)} prefetch={false} target="_blank" rel="noopener">
          <FileText strokeWidth={1.5} aria-hidden />
          {c.handover}
        </Link>
      </Button>
      {settled ? (
        <Button className="h-12 text-base" onClick={onCloseTable}>
          {c.closeTable}
        </Button>
      ) : (
        <Button className="h-12 text-base" onClick={onNext}>
          {c.nextPayment}
        </Button>
      )}
      <Button variant="ghost" className="h-11" onClick={onDismiss}>
        {c.cancel}
      </Button>
    </div>
  );
}
