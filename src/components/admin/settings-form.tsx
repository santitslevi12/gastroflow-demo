"use client";

import { useState } from "react";
import { Field, InlineError, NativeSelect, NumberInput, TextInput, parseIntText, useAdminMutation } from "@/components/admin/form";
import { Button } from "@/components/ui/button";
import { saveSettingsAction } from "@/lib/actions/admin";
import type { AdminSettings, OrderingMode } from "@/lib/admin/types";
import { hu } from "@/lib/i18n/hu";

const t = hu.admin;

/** "12.50" → "12,5" for display (text only, never a float). */
function pctForDisplay(value: string): string {
  const [whole, fraction = ""] = value.split(".");
  const trimmed = fraction.replace(/0+$/, "");
  return trimmed ? `${whole},${trimmed}` : whole;
}

export function SettingsForm({ slug, settings }: { slug: string; settings: AdminSettings }) {
  const [name, setName] = useState(settings.name);
  const [orderingMode, setOrderingMode] = useState<OrderingMode>(settings.orderingMode);
  const [fee, setFee] = useState(pctForDisplay(settings.serviceFeePct));
  const [cutoff, setCutoff] = useState(String(settings.businessDayCutoffHour));
  const [warn, setWarn] = useState(String(settings.kdsWarnMinutes));
  const [late, setLate] = useState(String(settings.kdsLateMinutes));
  const { run, error } = useAdminMutation();
  const [busy, setBusy] = useState(false);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    await run(
      () =>
        saveSettingsAction(slug, {
          name,
          orderingMode,
          serviceFeePct: fee,
          businessDayCutoffHour: parseIntText(cutoff) ?? -1,
          kdsWarnMinutes: parseIntText(warn) ?? -1,
          kdsLateMinutes: parseIntText(late) ?? -1,
        }),
      { success: t.settings.saved },
    );
    setBusy(false);
  }

  return (
    <form onSubmit={submit} className="grid max-w-2xl gap-5">
      <Field label={t.settings.name}>
        {(id) => <TextInput id={id} value={name} onChange={setName} maxLength={120} required />}
      </Field>

      <Field label={t.settings.orderingMode} hint={t.settings.orderingModeHints[orderingMode]}>
        {(id, hintId) => (
          <NativeSelect
            id={id}
            describedBy={hintId}
            value={orderingMode}
            onChange={setOrderingMode}
            options={(["waiter_approval", "pin_required"] as const).map((mode) => ({
              value: mode,
              label: t.settings.orderingModes[mode],
            }))}
          />
        )}
      </Field>

      <div className="grid gap-5 sm:grid-cols-2">
        <Field label={t.settings.serviceFee} hint={t.settings.serviceFeeHint}>
          {(id, hintId) => (
            <TextInput id={id} aria-describedby={hintId} inputMode="decimal" value={fee} onChange={setFee} className="tabular-nums" />
          )}
        </Field>
        <Field label={t.settings.cutoff} hint={t.settings.cutoffHint}>
          {(id, hintId) => (
            <NativeSelect
              id={id}
              describedBy={hintId}
              value={cutoff}
              onChange={setCutoff}
              options={Array.from({ length: 12 }, (_, hour) => ({ value: String(hour), label: t.settings.cutoffValue(hour) }))}
            />
          )}
        </Field>
        <Field label={t.settings.kdsWarn} hint={t.settings.kdsHint}>
          {(id, hintId) => <NumberInput id={id} aria-describedby={hintId} value={warn} onChange={setWarn} />}
        </Field>
        <Field label={t.settings.kdsLate}>{(id) => <NumberInput id={id} value={late} onChange={setLate} />}</Field>
      </div>

      <InlineError message={error} />
      <div>
        <Button type="submit" className="h-10 px-5" disabled={busy}>
          {busy ? t.common.saving : t.common.save}
        </Button>
      </div>
    </form>
  );
}
