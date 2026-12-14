import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PinPad } from "@/components/staff/pin-pad";
import { staffLoginAction } from "@/lib/actions/staff-auth";
import { getCurrentStaff } from "@/lib/auth/guards";
import { roleHomePath } from "@/lib/auth/roles";
import { hu } from "@/lib/i18n/hu";
import { getRestaurantBySlug } from "@/lib/services/restaurants";

export const metadata: Metadata = {
  title: `${hu.staffLogin.pageTitle} · ${hu.app.name}`,
  robots: { index: false, follow: false },
};

export default async function StaffLoginPage({ params }: PageProps<"/r/[slug]/staff/login">) {
  const { slug } = await params;
  const restaurant = await getRestaurantBySlug(slug);
  if (!restaurant) notFound();

  // Already signed in here (any role): go straight to that role's surface.
  const current = await getCurrentStaff(slug);
  if (current) redirect(roleHomePath(slug, current.role));

  return (
    <main className="surface-staff flex flex-1 flex-col bg-background">
      <header className="border-b border-border bg-surface px-4 py-3">
        <p className="text-base font-semibold text-foreground">{restaurant.name}</p>
        <p className="text-sm text-muted-foreground">{hu.staffLogin.pageTitle}</p>
      </header>
      <div className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-8">
        <h1 className="text-center text-lg font-medium text-foreground">{hu.staffLogin.prompt}</h1>
        <PinPad action={staffLoginAction.bind(null, restaurant.slug)} />
      </div>
    </main>
  );
}
