import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { HandoverSheet } from "@/components/waiter/handover-sheet";
import { PrintButton } from "@/components/waiter/print-button";
import { requireStaff } from "@/lib/auth/guards";
import { SURFACE_ROLES } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getHandover } from "@/lib/services/payments";

export const metadata: Metadata = {
  title: `${hu.handover.pageTitle} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

/** "Pénztári átadólap" of one payment (waiter or admin of the same restaurant). */
export default async function HandoverPage({ params }: PageProps<"/r/[slug]/staff/waiter/payments/[paymentId]">) {
  const { slug, paymentId } = await params;
  const identity = await requireStaff({ slug, roles: SURFACE_ROLES.waiter });
  const id = z.uuid().safeParse(paymentId);
  if (!id.success) notFound();
  const data = await getHandover(identity.restaurant.id, id.data);
  if (!data) notFound();

  return (
    <main className="surface-staff flex min-h-dvh flex-col gap-4 bg-background p-4">
      <div data-print-hide="" className="mx-auto flex w-full max-w-md justify-between gap-2">
        <Button asChild variant="outline" className="h-11">
          <Link href={`/r/${slug}/staff/waiter`}>{hu.handover.back}</Link>
        </Button>
        <PrintButton label={hu.handover.print} />
      </div>
      <HandoverSheet data={data} />
    </main>
  );
}
