"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Flutter's SnackBar: default dark, or the green/red the screen asks for. */
export type SnackTone = "plain" | "ok" | "error";
export type Snack = { text: string; tone: SnackTone; id: number } | null;

export function useSnack(ms = 4000) {
  const [snack, setSnack] = useState<Snack>(null);
  const counter = useRef(0);
  useEffect(() => {
    if (!snack) return;
    const timer = window.setTimeout(() => setSnack(null), ms);
    return () => window.clearTimeout(timer);
  }, [snack, ms]);
  const say = useCallback((text: string, tone: SnackTone = "plain") => {
    counter.current += 1;
    setSnack({ text, tone, id: counter.current });
  }, []);
  return { snack, say };
}

export function SnackView({ snack }: { snack: Snack }) {
  if (!snack) return null;
  const bg = snack.tone === "ok" ? "bg-[#16A34A]" : snack.tone === "error" ? "bg-[#DC2626]" : "bg-[#323232]";
  return (
    <div role="status" aria-live="polite" className={`fixed bottom-6 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-lg px-4 py-3 text-sm font-medium text-white shadow-lg ${bg}`}>
      {snack.text}
    </div>
  );
}

export const FIELD = "w-full rounded-lg border border-[#E5E7EB] bg-white px-3 py-3 text-sm outline-none focus:border-[#3B82F6] focus:ring-2 focus:ring-[#3B82F6]/20";
export const FIELD_ERROR = "border-[#DC2626] focus:border-[#DC2626] focus:ring-[#DC2626]/20";
