"use client";

import { ArrowLeft, ArrowRight, ExternalLink, LogIn } from "lucide-react";
import Link from "next/link";
import { QRCodeSVG } from "qrcode.react";
import { useId, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { isTrivialPin } from "@/lib/validation/pin-rules";
import { createSandboxAction, type SandboxActionResult } from "@/lib/actions/demo";
import { slugProblem, suggestSlug } from "@/lib/demo/slug";
import { hu } from "@/lib/i18n/hu";

const t = hu.landing.wizard;

type Created = Extract<SandboxActionResult, { ok: true }>;
type Step = 0 | 1 | 2;

const INPUT =
  "h-11 w-full rounded-md border border-input bg-surface px-3 text-base outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-invalid:border-danger";

function errorFor(result: Exclude<SandboxActionResult, Created>): { step: Step; message: string } {
  switch (result.code) {
    case "slug_format":
    case "slug_reserved":
    case "slug_taken":
      return { step: 1, message: t.errors[result.code] };
    case "pin_format":
    case "pin_trivial":
      return { step: 2, message: t.errors[result.code] };
    case "rate_limited":
      return { step: 2, message: hu.landing.errors.rateLimited(Math.max(1, Math.ceil(result.retryAfterSeconds / 60))) };
    case "sandbox_cap":
    case "invalid_input":
    case "unavailable":
    case "unexpected":
      return { step: 2, message: t.errors[result.code] };
  }
}

export function SandboxWizard({ appUrl }: { appUrl: string }) {
  const id = useId();
  const [step, setStep] = useState<Step>(0);
  const [name, setName] = useState("");
  const [slug, setSlug] = useState("");
  const [slugEdited, setSlugEdited] = useState(false);
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [created, setCreated] = useState<Created | null>(null);
  const [pending, startTransition] = useTransition();

  const nameValid = name.trim().length >= 2 && name.trim().length <= 60;
  const problem = slug ? slugProblem(slug) : "format";
  const pinValid = /^[0-9]{4}$/.test(pin) && !isTrivialPin(pin);

  const goNext = () => {
    setError(null);
    if (step === 0) {
      if (!nameValid) return setError(t.errors.name);
      if (!slugEdited) setSlug(suggestSlug(name));
      setStep(1);
    } else if (step === 1) {
      if (problem) return setError(t.errors[problem === "format" ? "slug_format" : "slug_reserved"]);
      setStep(2);
    }
  };

  const submit = () => {
    setError(null);
    if (!/^[0-9]{4}$/.test(pin)) return setError(t.errors.pin_format);
    if (isTrivialPin(pin)) return setError(t.errors.pin_trivial);
    startTransition(async () => {
      const result = await createSandboxAction({ name: name.trim(), slug, adminPin: pin });
      if (result.ok) {
        setCreated(result);
        setPin("");
        return;
      }
      const failure = errorFor(result);
      setStep(failure.step);
      setError(failure.message);
    });
  };

  const restart = () => {
    setCreated(null);
    setStep(0);
    setName("");
    setSlug("");
    setSlugEdited(false);
    setPin("");
    setError(null);
  };

  if (created) {
    const guestUrl = `${appUrl.replace(/\/+$/, "")}${created.table1Path}`;
    return (
      <div className="grid gap-5 md:grid-cols-[auto_1fr]" aria-live="polite">
        <figure className="grid justify-items-center gap-2 rounded-lg border border-border bg-surface p-4">
          <figcaption className="text-sm font-medium">{t.tableQr}</figcaption>
          <QRCodeSVG value={guestUrl} size={220} level="H" marginSize={2} role="img" aria-label={t.qrAlt(created.name)} />
        </figure>
        <div className="grid content-start gap-3">
          <h3 className="text-lg font-semibold">{t.doneTitle(created.name)}</h3>
          <p className="text-sm text-muted-foreground">{t.tableQrHint}</p>
          <div className="flex flex-wrap gap-2">
            <Button className="h-10" asChild>
              <Link href={`/r/${created.slug}/staff/login`}>
                <LogIn strokeWidth={1.5} aria-hidden />
                {t.adminLogin}
              </Link>
            </Button>
            <Button variant="outline" className="h-10" asChild>
              <Link href={created.table1Path}>
                <ExternalLink strokeWidth={1.5} aria-hidden />
                {t.openGuest}
              </Link>
            </Button>
          </div>
          <p className="text-sm text-muted-foreground">{t.adminLoginHint}</p>
          <p className="text-sm text-muted-foreground">{t.note}</p>
          <div>
            <Button variant="outline" className="h-10" onClick={restart}>
              {t.another}
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const errorId = `${id}-error`;
  return (
    <form
      className="grid max-w-xl gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (step === 2) submit();
        else goNext();
      }}
      noValidate
    >
      <ol className="flex flex-wrap gap-2 text-sm" aria-label={t.stepLabel(step + 1, 3)}>
        {t.steps.map((label, index) => (
          <li
            key={label}
            aria-current={index === step ? "step" : undefined}
            className={
              index === step
                ? "rounded-md bg-primary px-3 py-1 text-primary-foreground"
                : "rounded-md border border-border px-3 py-1 text-muted-foreground"
            }
          >
            <span className="tabular-nums">{index + 1}.</span> {label}
          </li>
        ))}
      </ol>

      {step === 0 ? (
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t.name}</span>
          <input
            className={INPUT}
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={60}
            autoComplete="organization"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : `${id}-name-hint`}
          />
          <span id={`${id}-name-hint`} className="text-sm text-muted-foreground">{t.nameHint}</span>
        </label>
      ) : null}

      {step === 1 ? (
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t.slug}</span>
          <input
            className={`${INPUT} font-mono`}
            value={slug}
            onChange={(event) => {
              setSlugEdited(true);
              setSlug(event.target.value.toLowerCase().replace(/\s+/g, "-"));
              setError(null);
            }}
            maxLength={40}
            spellCheck={false}
            autoCapitalize="none"
            aria-invalid={error || (slug && problem) ? true : undefined}
            aria-describedby={error ? errorId : `${id}-slug-hint`}
            autoFocus
          />
          <span id={`${id}-slug-hint`} className="text-sm text-muted-foreground">
            {t.slugHint} <span className="font-mono">{t.slugPreview(slug || "…")}</span>
          </span>
          {slug && problem && !error ? (
            <span className="text-sm text-warning">{t.errors[problem === "format" ? "slug_format" : "slug_reserved"]}</span>
          ) : null}
        </label>
      ) : null}

      {step === 2 ? (
        <label className="grid gap-1.5">
          <span className="text-sm font-medium">{t.pin}</span>
          <input
            className={`${INPUT} w-32 font-mono tracking-[0.3em] tabular-nums`}
            value={pin}
            onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 4))}
            inputMode="numeric"
            autoComplete="off"
            type="password"
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : `${id}-pin-hint`}
            autoFocus
          />
          <span id={`${id}-pin-hint`} className="text-sm text-muted-foreground">{t.pinHint}</span>
        </label>
      ) : null}

      {error ? (
        <p id={errorId} role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        {step > 0 ? (
          <Button
            type="button"
            variant="outline"
            className="h-10"
            disabled={pending}
            onClick={() => {
              setError(null);
              setStep((step - 1) as Step);
            }}
          >
            <ArrowLeft strokeWidth={1.5} aria-hidden />
            {t.back}
          </Button>
        ) : null}
        {step < 2 ? (
          <Button type="submit" className="h-10">
            {t.next}
            <ArrowRight strokeWidth={1.5} aria-hidden />
          </Button>
        ) : (
          <Button type="submit" className="h-10" disabled={pending || !pinValid}>
            {pending ? t.creating : t.create}
          </Button>
        )}
      </div>
      <p className="text-sm text-muted-foreground">{t.note}</p>
    </form>
  );
}
