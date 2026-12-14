import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { GuestApp } from "@/components/guest/guest-app";
import { readGuestToken } from "@/lib/auth/guest-cookie";
import { GUEST_LANG_COOKIE, parseGuestLang } from "@/lib/i18n/guest";
import { hu } from "@/lib/i18n/hu";
import { loadGuestTableContext, resolveGuestAuth } from "@/lib/services/guest-access";
import { getGuestSnapshot } from "@/lib/services/guest-snapshot";
import { getGuestMenu } from "@/lib/services/menu";

export const metadata: Metadata = {
  title: hu.app.name,
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/**
 * Guest menu (CLAUDE.md §3.5, §8 Warm Editorial). Browsing always works;
 * ordering, "Asztal rendelései" and service calls need an open, QR-enabled
 * session and a gf_guest cookie (issued by a Server Action after load, since
 * Server Components cannot set cookies). Unknown tokens get the neutral 404.
 */
export default async function GuestTablePage({ params }: PageProps<"/r/[slug]/t/[qrToken]">) {
  const { slug, qrToken } = await params;
  const ctx = await loadGuestTableContext(slug, qrToken);
  if (!ctx) notFound();

  const auth = await resolveGuestAuth(ctx, await readGuestToken());
  const [menu, snapshot] = await Promise.all([getGuestMenu(ctx.restaurant.id), getGuestSnapshot(ctx, auth)]);
  const lang = parseGuestLang((await cookies()).get(GUEST_LANG_COOKIE)?.value);

  return (
    <GuestApp
      slug={ctx.restaurant.slug}
      qrToken={qrToken}
      restaurantName={ctx.restaurant.name}
      table={{ number: ctx.table.number, label: ctx.table.label }}
      timezone={ctx.restaurant.timezone}
      menu={menu}
      initialSnapshot={snapshot}
      initialLang={lang}
    />
  );
}
