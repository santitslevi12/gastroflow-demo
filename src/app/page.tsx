import { hu } from "@/lib/i18n/hu";

export default function HomePage() {
  return (
    <main className="surface-landing flex flex-1 items-center justify-center bg-background p-6">
      <h1 className="text-2xl font-semibold tracking-tight text-foreground">{hu.app.name}</h1>
    </main>
  );
}
