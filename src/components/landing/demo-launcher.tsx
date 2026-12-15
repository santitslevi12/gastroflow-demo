"use client";

import { ChefHat, ConciergeBell, LayoutDashboard, RotateCcw, Smartphone, Wine } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { useState, useTransition, type ReactNode } from "react";
import { toast } from "sonner";
import { ConfirmDialog } from "@/components/admin/form";
import { Button } from "@/components/ui/button";
import { demoQuickLoginAction, resetDemoAction, type DemoActionFailure } from "@/lib/actions/demo";
import { hu } from "@/lib/i18n/hu";

const t = hu.landing;

type StaffRole = "admin" | "waiter" | "kitchen" | "bar";

function failureMessage(result: DemoActionFailure): string {
  switch (result.code) {
    case "rate_limited":
      return t.errors.rateLimited(Math.max(1, Math.ceil(result.retryAfterSeconds / 60)));
    case "unavailable":
      return t.demo.unavailable;
    case "invalid_input":
      return t.errors.invalid_input;
    default:
      return t.errors.unexpected;
  }
}

const ROLE_ICONS: Record<StaffRole, ReactNode> = {
  waiter: <ConciergeBell strokeWidth={1.5} aria-hidden className="size-5" />,
  kitchen: <ChefHat strokeWidth={1.5} aria-hidden className="size-5" />,
  bar: <Wine strokeWidth={1.5} aria-hidden className="size-5" />,
  admin: <LayoutDashboard strokeWidth={1.5} aria-hidden className="size-5" />,
};

const TILE =
  "flex min-h-20 w-full items-start gap-3 rounded-md border border-border bg-surface p-3 text-left outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60";

export function DemoLauncher({ guestUrl, guestPath }: { guestUrl: string | null; guestPath: string | null }) {
  const router = useRouter();
  const [pendingRole, setPendingRole] = useState<StaffRole | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [resetting, startReset] = useTransition();

  const login = async (role: StaffRole) => {
    setPendingRole(role);
    try {
      // Redirects on success; only failures return.
      const result = await demoQuickLoginAction({ role });
      if (result && !result.ok) toast.error(failureMessage(result));
    } catch {
      // A redirect is not an error; anything else is shown generically.
    } finally {
      setPendingRole(null);
    }
  };

  const reset = () =>
    startReset(async () => {
      const result = await resetDemoAction({});
      if (result.ok) {
        toast.success(t.demo.resetDone);
        setConfirming(false);
        router.refresh();
      } else {
        toast.error(failureMessage(result));
      }
    });

  return (
    <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
      <figure className="grid justify-items-center gap-3 rounded-lg border border-border bg-surface p-5">
        {guestUrl ? (
          <>
            <figcaption className="text-center">
              <span className="block text-lg font-semibold">{t.demo.qrTitle}</span>
              <span className="block max-w-80 text-sm text-muted-foreground">{t.demo.qrCaption}</span>
            </figcaption>
            <QRCodeSVG value={guestUrl} size={320} level="H" marginSize={2} role="img" aria-label={t.demo.qrAlt} className="h-auto w-full max-w-80" />
            <p className="max-w-80 break-all text-center font-mono text-xs text-muted-foreground">{guestUrl}</p>
          </>
        ) : (
          <p className="max-w-80 text-sm text-muted-foreground">{t.demo.noTable}</p>
        )}
      </figure>

      <div className="grid content-start gap-4">
        <h3 className="text-base font-semibold">{t.demo.rolesTitle}</h3>
        <ul className="grid gap-2 sm:grid-cols-2">
          <li>
            {guestPath ? (
              <Link href={guestPath} className={TILE}>
                <Smartphone strokeWidth={1.5} aria-hidden className="size-5" />
                <span>
                  <span className="block font-medium">{t.demo.roles.guest.title}</span>
                  <span className="block text-sm text-muted-foreground">{t.demo.roles.guest.hint}</span>
                </span>
              </Link>
            ) : (
              <button type="button" className={TILE} disabled>
                <Smartphone strokeWidth={1.5} aria-hidden className="size-5" />
                <span className="block font-medium">{t.demo.roles.guest.title}</span>
              </button>
            )}
          </li>
          {(["waiter", "kitchen", "bar", "admin"] as const).map((role) => (
            <li key={role}>
              <button type="button" className={TILE} disabled={pendingRole !== null} onClick={() => login(role)}>
                {ROLE_ICONS[role]}
                <span>
                  <span className="block font-medium">{t.demo.roles[role].title}</span>
                  <span className="block text-sm text-muted-foreground">
                    {pendingRole === role ? t.demo.signingIn : t.demo.roles[role].hint}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="border-t border-border pt-4">
          <Button variant="outline" className="h-10" onClick={() => setConfirming(true)}>
            <RotateCcw strokeWidth={1.5} aria-hidden />
            {t.demo.reset}
          </Button>
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t.demo.resetTitle}
        description={t.demo.resetDescription}
        confirmLabel={resetting ? t.demo.resetting : t.demo.resetConfirm}
        busy={resetting}
        onCancel={() => setConfirming(false)}
        onConfirm={reset}
      />
    </div>
  );
}
