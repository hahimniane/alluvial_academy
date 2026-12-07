"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { dateLocale, tr } from "@/lib/i18n";
import { reviewStatusClasses, reviewStatusLabel, type ReviewStatus } from "@/lib/formReview";

export type Toast = { text: string; tone: "ok" | "error" } | null;

/** 'MMM d, h:mm a'. */
export function shortDateTime(ms: number | null): string {
  if (ms === null) return "—";
  return new Date(ms).toLocaleString(dateLocale(), { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

/** 'MMM yyyy'. */
export function monthLabel(yearMonth: string): string {
  const [y, m] = yearMonth.split("-").map(Number);
  if (!y || !m) return yearMonth;
  return new Date(y, m - 1, 1).toLocaleDateString(dateLocale(), { month: "short", year: "numeric" });
}

const escapeStack: Array<{ current: () => void }> = [];

/** Escape closes only the top-most open layer, like a Flutter dialog over a popup. */
export function useEscape(onClose: () => void) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const entry = { current: () => ref.current() };
    escapeStack.push(entry);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && escapeStack[escapeStack.length - 1] === entry) entry.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      const index = escapeStack.indexOf(entry);
      if (index >= 0) escapeStack.splice(index, 1);
    };
  }, []);
}

export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = "max-w-md",
  height,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  height?: string;
}) {
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" className={`flex w-full ${width} ${height ?? "max-h-[90vh]"} flex-col overflow-hidden rounded-xl bg-white shadow-xl`}>
        <header className="flex items-center gap-2 border-b border-[#E2E8F0] px-4 py-3">
          <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[#1E293B]">{title}</h2>
          <button type="button" onClick={onClose} aria-label={tr("Close")} className="grid h-8 w-8 place-items-center rounded-full text-[#64748B] hover:bg-[#F1F5F9]">
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? <footer className="flex justify-end gap-2 border-t border-[#E2E8F0] px-4 py-3">{footer}</footer> : null}
      </section>
    </div>
  );
}

export function Sheet({ onClose, children }: { onClose: () => void; children: ReactNode }) {
  useEscape(onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-end bg-black/40" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" className="flex max-h-[92vh] w-full flex-col overflow-hidden rounded-t-2xl bg-white shadow-xl">
        <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-[#CBD5E1]" aria-hidden />
        {children}
      </section>
    </div>
  );
}

export function StatusPill({ status }: { status: string }) {
  const done = status === "completed";
  return (
    <span className={`inline-flex rounded px-1.5 py-0.5 text-[10px] font-semibold ${done ? "bg-[#DCFCE7] text-[#16A34A]" : "bg-[#FEF3C7] text-[#D97706]"}`}>
      {done ? tr("Done") : tr("Pending")}
    </span>
  );
}

export function ReviewBadge({ status }: { status: ReviewStatus }) {
  return <span className={`inline-flex shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${reviewStatusClasses(status)}`}>{tr(reviewStatusLabel(status))}</span>;
}

export function Spinner({ size = 20 }: { size?: number }) {
  return <span className="inline-block animate-spin rounded-full border-2 border-[#DBEAFE] border-t-[#0386FF]" style={{ width: size, height: size }} aria-hidden />;
}

export function ToastView({ toast }: { toast: Toast }) {
  if (!toast) return null;
  return (
    <div
      role="status"
      className={`fixed bottom-6 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-lg px-4 py-3 text-sm font-semibold text-white shadow-lg ${
        toast.tone === "ok" ? "bg-[#059669]" : "bg-[#DC2626]"
      }`}
    >
      {toast.text}
    </div>
  );
}
