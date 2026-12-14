"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Short two-tone chime via Web Audio. Browsers only allow audio after a user
 * gesture, so "Hang bekapcsolása" creates/resumes the AudioContext; after
 * that `chime()` plays for new fired items. Turning it off closes the context.
 */
export type ChimeState = "off" | "on" | "unsupported";

type AudioContextCtor = typeof AudioContext;

function audioContextCtor(): AudioContextCtor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { AudioContext?: AudioContextCtor; webkitAudioContext?: AudioContextCtor };
  return w.AudioContext ?? w.webkitAudioContext ?? null;
}

function tone(ctx: AudioContext, frequency: number, start: number, duration: number) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = "sine";
  osc.frequency.setValueAtTime(frequency, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(0.25, start + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain).connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

export function useChime(): { state: ChimeState; toggle: () => void; chime: () => void } {
  const [state, setState] = useState<ChimeState>("off");
  const ctxRef = useRef<AudioContext | null>(null);

  const chime = useCallback(() => {
    const ctx = ctxRef.current;
    if (!ctx || ctx.state !== "running") return;
    const t = ctx.currentTime;
    tone(ctx, 880, t, 0.18);
    tone(ctx, 1320, t + 0.2, 0.28);
  }, []);

  const toggle = useCallback(() => {
    if (ctxRef.current) {
      void ctxRef.current.close().catch(() => {});
      ctxRef.current = null;
      setState("off");
      return;
    }
    const Ctor = audioContextCtor();
    if (!Ctor) {
      setState("unsupported");
      return;
    }
    try {
      const ctx = new Ctor();
      ctxRef.current = ctx;
      void ctx
        .resume()
        .then(() => {
          setState("on");
          chime();
        })
        .catch(() => setState("unsupported"));
    } catch {
      setState("unsupported");
    }
  }, [chime]);

  useEffect(
    () => () => {
      void ctxRef.current?.close().catch(() => {});
      ctxRef.current = null;
    },
    [],
  );

  return { state, toggle, chime };
}
