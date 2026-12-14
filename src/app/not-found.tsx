import { hu } from "@/lib/i18n/hu";

/** Neutral 404 (also used for unknown QR tokens and restaurants). */
export default function NotFound() {
  return (
    <main className="surface-landing flex flex-1 flex-col items-center justify-center gap-2 bg-background p-6 text-center">
      <h1 className="text-lg font-semibold text-foreground">{hu.notFound.title}</h1>
      <p className="text-sm text-muted-foreground">{hu.notFound.body}</p>
    </main>
  );
}
