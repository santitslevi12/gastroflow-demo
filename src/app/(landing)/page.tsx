import { DemoLauncher } from "@/components/landing/demo-launcher";
import { SandboxWizard } from "@/components/landing/sandbox-wizard";
import { Toaster } from "@/components/ui/sonner";
import { getPublicEnv } from "@/lib/env";
import { hu } from "@/lib/i18n/hu";
import { getDemoLauncher } from "@/lib/services/demo";

// Live data (Table 1 QR, lazy purge of expired sandboxes): never prerendered.
export const dynamic = "force-dynamic";

const t = hu.landing;

export default async function HomePage() {
  const launcher = await getDemoLauncher();
  const appUrl = getPublicEnv().NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");

  return (
    <main className="surface-landing flex-1 bg-background text-foreground">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-8 lg:px-8 lg:py-12">
        <header className="grid max-w-3xl gap-3 border-b border-border pb-8">
          <h1 className="text-3xl font-semibold tracking-tight">{t.title}</h1>
          <p className="text-lg text-muted-foreground">{t.tagline}</p>
          <p className="leading-relaxed">{t.statement}</p>
        </header>

        <section aria-labelledby="demo-title" className="grid gap-4 border-b border-border pb-8">
          <div className="grid gap-1">
            <h2 id="demo-title" className="text-xl font-semibold">{t.demo.title}</h2>
            <p className="max-w-3xl text-sm text-muted-foreground">{t.demo.description}</p>
          </div>
          {launcher.available ? (
            <DemoLauncher
              guestUrl={launcher.table1Path ? `${appUrl}${launcher.table1Path}` : null}
              guestPath={launcher.table1Path}
            />
          ) : (
            <p className="rounded-lg border border-border bg-surface p-4 text-sm text-muted-foreground">{t.demo.unavailable}</p>
          )}
        </section>

        <section aria-labelledby="wizard-title" className="grid gap-4">
          <div className="grid gap-1">
            <h2 id="wizard-title" className="text-xl font-semibold">{t.wizard.title}</h2>
            <p className="max-w-3xl text-sm text-muted-foreground">{t.wizard.description}</p>
          </div>
          <SandboxWizard appUrl={appUrl} />
        </section>

        <footer className="border-t border-border pt-4 text-sm text-muted-foreground">{t.footer}</footer>
      </div>
      <Toaster position="top-center" />
    </main>
  );
}
