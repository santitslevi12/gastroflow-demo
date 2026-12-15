"use client";

import { cn } from "cn";
import { Search } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { listStationMenuAction, setAvailabilityAction } from "@/lib/actions/kds";
import { hu } from "@/lib/i18n/hu";
import type { KdsStation, KdsStationMenuItem } from "@/lib/kds/types";
import { useLiveSync } from "@/lib/realtime/use-live-sync";

/** "Kifogyott tételek": this station's menu items with instant availability toggles (CLAUDE.md §5.7). */
export function KdsSoldOutSheet({
  open,
  onOpenChange,
  slug,
  station,
  menuTopic,
  onUnauthorized,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  slug: string;
  station: KdsStation;
  menuTopic: string;
  onUnauthorized: () => void;
}) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="surface-kds w-full gap-0 sm:max-w-md [&_[data-slot=sheet-close]]:after:-inset-2.5" closeLabel={hu.ui.close}>
        <SheetHeader className="border-b border-border p-4 pr-12">
          <SheetTitle className="text-xl">{hu.kds.soldOut.title}</SheetTitle>
          <SheetDescription className="text-sm">{hu.kds.soldOut.description}</SheetDescription>
        </SheetHeader>
        {open ? (
          <SoldOutList slug={slug} station={station} menuTopic={menuTopic} onUnauthorized={onUnauthorized} />
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function SoldOutList({
  slug,
  station,
  menuTopic,
  onUnauthorized,
}: {
  slug: string;
  station: KdsStation;
  menuTopic: string;
  onUnauthorized: () => void;
}) {
  const [items, setItems] = useState<KdsStationMenuItem[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [query, setQuery] = useState("");

  const load = useCallback(async () => {
    try {
      const result = await listStationMenuAction(slug, station);
      if (!result.ok) {
        if (result.code === "unauthorized") onUnauthorized();
        setLoadFailed(true);
        return;
      }
      setItems(result.items);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [slug, station, onUnauthorized]);

  useEffect(() => {
    let cancelled = false;
    listStationMenuAction(slug, station)
      .then((result) => {
        if (cancelled) return;
        if (result.ok) setItems(result.items);
        else setLoadFailed(true);
      })
      .catch(() => {
        if (!cancelled) setLoadFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [slug, station]);

  useLiveSync(menuTopic, load);

  async function toggle(item: KdsStationMenuItem, available: boolean) {
    setSaveError(null);
    setPending((current) => new Set(current).add(item.id));
    setItems((current) => current?.map((row) => (row.id === item.id ? { ...row, isAvailable: available } : row)) ?? null);
    let ok = false;
    try {
      const result = await setAvailabilityAction(slug, station, { menuItemId: item.id, available });
      ok = result.ok;
      if (!result.ok && result.code === "unauthorized") onUnauthorized();
    } catch {
      ok = false;
    }
    if (!ok) {
      setItems((current) =>
        current?.map((row) => (row.id === item.id ? { ...row, isAvailable: !available } : row)) ?? null,
      );
      setSaveError(hu.kds.soldOut.saveError);
    }
    setPending((current) => {
      const next = new Set(current);
      next.delete(item.id);
      return next;
    });
  }

  const groups = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("hu-HU");
    const map = new Map<string, KdsStationMenuItem[]>();
    for (const item of items ?? []) {
      if (needle && !item.nameHu.toLocaleLowerCase("hu-HU").includes(needle)) continue;
      const list = map.get(item.categoryHu) ?? [];
      list.push(item);
      map.set(item.categoryHu, list);
    }
    return [...map.entries()];
  }, [items, query]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="border-b border-border p-4">
        <Label htmlFor="kds-sold-out-search" className="mb-2 text-sm">
          {hu.kds.soldOut.search}
        </Label>
        <div className="relative">
          <Search
            strokeWidth={1.5}
            className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            id="kds-sold-out-search"
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={hu.kds.soldOut.searchPlaceholder}
            className="h-12 pl-10 text-base"
            autoComplete="off"
          />
        </div>
        {saveError ? (
          <p role="alert" className="mt-2 text-sm text-danger">
            {saveError}
          </p>
        ) : null}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {items === null && !loadFailed ? (
          <div className="flex flex-col gap-2 p-4" aria-label={hu.kds.soldOut.loading}>
            {Array.from({ length: 6 }, (_, index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : null}
        {loadFailed && items === null ? (
          <p role="alert" className="p-4 text-base text-danger">
            {hu.kds.soldOut.loadError}
          </p>
        ) : null}
        {items !== null && groups.length === 0 ? (
          <p className="p-4 text-base text-muted-foreground">{hu.kds.soldOut.empty}</p>
        ) : null}
        {groups.map(([category, list]) => (
          <section key={category} aria-label={category}>
            <h3 className="border-b border-border bg-background px-4 py-2 text-sm font-semibold text-muted-foreground">
              {category}
            </h3>
            <ul>
              {list.map((item) => {
                const id = `kds-avail-${item.id}`;
                return (
                  <li key={item.id} className="border-b border-border">
                    <label htmlFor={id} className="flex min-h-14 cursor-pointer items-center gap-3 px-4 py-2">
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-base font-medium">{item.nameHu}</span>
                        <span className={cn("text-sm", item.isAvailable ? "text-muted-foreground" : "text-danger")}>
                          {item.isAvailable ? hu.kds.soldOut.available : hu.kds.soldOut.unavailable}
                        </span>
                      </span>
                      <Switch
                        id={id}
                        checked={item.isAvailable}
                        disabled={pending.has(item.id)}
                        aria-label={hu.kds.soldOut.toggle(item.nameHu)}
                        className="scale-125"
                        onCheckedChange={(checked) => void toggle(item, checked)}
                      />
                    </label>
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}
