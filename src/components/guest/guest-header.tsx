"use client";

import { useEffect, useRef, useState } from "react";
import { cn } from "cn";
import type { GuestLang } from "@/lib/i18n/guest";
import type { GuestDictionary } from "@/lib/i18n/hu";

/** Sticky guest header: restaurant, table, HU | EN toggle and scroll-spy category tabs. */

export function categorySectionId(categoryId: string): string {
  return `kategoria-${categoryId}`;
}

/** Scroll offset under the sticky header (matches the sections' scroll-margin). */
const SPY_TOP_OFFSET_PX = 132;
const CLICK_LOCK_MS = 900;

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function GuestHeader({
  restaurantName,
  tableLabel,
  lang,
  onLangChange,
  t,
  categories,
}: {
  restaurantName: string;
  tableLabel: string;
  lang: GuestLang;
  onLangChange: (lang: GuestLang) => void;
  t: GuestDictionary;
  categories: { id: string; name: string }[];
}) {
  return (
    <header className="sticky top-0 z-30 border-b border-border bg-background">
      <div className="mx-auto flex w-full max-w-[430px] items-center justify-between gap-3 px-4 pt-3">
        <div className="min-w-0">
          <h1 className="truncate text-lg font-semibold tracking-tight">{restaurantName}</h1>
          <p className="truncate text-sm text-muted-foreground tabular-nums">{tableLabel}</p>
        </div>
        <div role="group" aria-label={t.languageLabel} className="flex shrink-0 rounded-md border border-border">
          {(["hu", "en"] as const).map((code) => (
            <button
              key={code}
              type="button"
              lang={code}
              aria-label={t.languageNames[code]}
              aria-pressed={lang === code}
              onClick={() => onLangChange(code)}
              className="h-11 min-w-11 px-2 text-sm font-medium text-muted-foreground outline-none first:rounded-l-md last:rounded-r-md focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-primary aria-pressed:text-primary-foreground"
            >
              {t.languageCodes[code]}
            </button>
          ))}
        </div>
      </div>
      <CategoryTabs key={categories.map((category) => category.id).join("|")} categories={categories} label={t.categoriesLabel} />
    </header>
  );
}

function CategoryTabs({ categories, label }: { categories: { id: string; name: string }[]; label: string }) {
  const [active, setActive] = useState<string | null>(categories[0]?.id ?? null);
  const listRef = useRef<HTMLDivElement>(null);
  const lockUntil = useRef(0);

  // Scroll-spy: the first category (in menu order) whose section crosses the
  // band just below the sticky header is active.
  useEffect(() => {
    const sections = categories
      .map((category) => document.getElementById(categorySectionId(category.id)))
      .filter((element): element is HTMLElement => element !== null);
    if (sections.length === 0) return;
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const id = entry.target.getAttribute("data-category-id");
          if (!id) continue;
          if (entry.isIntersecting) visible.add(id);
          else visible.delete(id);
        }
        if (performance.now() < lockUntil.current) return;
        const first = categories.find((category) => visible.has(category.id));
        if (first) setActive(first.id);
      },
      { rootMargin: `-${SPY_TOP_OFFSET_PX}px 0px -55% 0px`, threshold: 0 },
    );
    for (const section of sections) observer.observe(section);
    return () => observer.disconnect();
  }, [categories]);

  // Keep the active tab visible inside the horizontal strip.
  useEffect(() => {
    const list = listRef.current;
    const tab = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !tab) return;
    const left = tab.offsetLeft - 16;
    const right = tab.offsetLeft + tab.offsetWidth + 16 - list.clientWidth;
    if (list.scrollLeft > left) list.scrollTo({ left, behavior: prefersReducedMotion() ? "auto" : "smooth" });
    else if (list.scrollLeft < right) list.scrollTo({ left: right, behavior: prefersReducedMotion() ? "auto" : "smooth" });
  }, [active]);

  if (categories.length === 0) return null;

  // Event timestamps share performance.now()'s clock (ms since time origin).
  function jumpTo(id: string, eventTime: number) {
    setActive(id);
    lockUntil.current = eventTime + CLICK_LOCK_MS;
    document
      .getElementById(categorySectionId(id))
      ?.scrollIntoView({ behavior: prefersReducedMotion() ? "auto" : "smooth", block: "start" });
  }

  return (
    <nav aria-label={label} className="mx-auto w-full max-w-[430px]">
      <div ref={listRef} className="flex gap-1 overflow-x-auto px-4 pt-2 [scrollbar-width:none]">
        {categories.map((category) => (
          <button
            key={category.id}
            type="button"
            aria-current={active === category.id ? "true" : undefined}
            onClick={(event) => jumpTo(category.id, event.timeStamp)}
            className={cn(
              "h-11 shrink-0 border-b-2 px-3 text-sm font-medium whitespace-nowrap outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
              active === category.id
                ? "border-primary text-foreground"
                : "border-transparent text-muted-foreground hover:text-foreground",
            )}
          >
            {category.name}
          </button>
        ))}
      </div>
    </nav>
  );
}
