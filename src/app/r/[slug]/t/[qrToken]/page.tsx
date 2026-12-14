import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { hu } from "@/lib/i18n/hu";
import { findGuestTable } from "@/lib/services/tables";

export const metadata: Metadata = {
  title: hu.app.name,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Guest table entry (CLAUDE.md §3.5). Phase 1B only resolves the QR token and
 * shows the restaurant and table; the menu, ordering and gf_guest arrive later.
 * Unknown tokens get the neutral 404.
 */
export default async function GuestTablePage({ params }: PageProps<"/r/[slug]/t/[qrToken]">) {
  const { slug, qrToken } = await params;
  const guest = await findGuestTable(slug, qrToken);
  if (!guest) notFound();

  const tableLabel = guest.table.label ?? hu.guestTable.tableFallback(guest.table.number);

  return (
    <main className="surface-guest flex flex-1 flex-col bg-background text-foreground">
      <header className="mx-auto w-full max-w-[430px] border-b border-border px-4 pt-6 pb-4">
        <h1 className="text-xl font-semibold tracking-tight">{guest.restaurant.name}</h1>
        <p className="text-sm text-muted-foreground tabular-nums">{tableLabel}</p>
      </header>
      <section className="mx-auto w-full max-w-[430px] px-4 py-6">
        <p className="text-sm text-muted-foreground">{hu.guestTable.menuSoon}</p>
      </section>
    </main>
  );
}
