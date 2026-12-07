"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { initialsOf } from "@/lib/adminTasks";

export type Say = (text: string, tone?: "ok" | "error") => void;

const BTN = "inline-flex min-h-10 items-center justify-center gap-2 rounded-[10px] px-4 font-semibold disabled:cursor-not-allowed disabled:opacity-50";
export const BTN_PRIMARY = `${BTN} bg-[#0386FF] text-white hover:bg-[#0369D9]`;
export const BTN_SECONDARY = `${BTN} border border-[#CBD5E1] bg-white text-[#334155] hover:bg-[#F8FAFC]`;
export const BTN_DANGER = `${BTN} bg-[#DC2626] text-white hover:bg-[#B91C1C]`;
export const BTN_TEXT = "inline-flex items-center gap-1.5 rounded-lg px-2 py-1.5 font-semibold text-[#0386FF] hover:bg-[#EFF6FF] disabled:opacity-50";
export const INPUT = "w-full rounded-[10px] border border-[#CBD5E1] bg-white px-3 py-2 outline-none focus:border-[#0386FF] focus:ring-2 focus:ring-[#0386FF]/20 disabled:bg-[#F1F5F9]";

/** Runs one action at a time; a second click while it runs does nothing. */
export function useOnce() {
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  const run = async (fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    try {
      await fn();
    } finally {
      running.current = false;
      setBusy(false);
    }
  };
  return { busy, run };
}

export function Dialog({
  label,
  title,
  onClose,
  busy,
  width = 460,
  danger,
  header,
  footer,
  children,
}: {
  label: string;
  title?: ReactNode;
  onClose: () => void;
  busy?: boolean;
  width?: number;
  danger?: boolean;
  header?: ReactNode;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const busyRef = useRef(busy);
  busyRef.current = busy;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || busyRef.current) return;
      // Only the top-most dialog closes.
      const dialogs = document.querySelectorAll('[data-task-dialog="1"]');
      if (dialogs[dialogs.length - 1] !== boxRef.current) return;
      e.stopPropagation();
      closeRef.current();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <div className="fixed inset-0 z-[60] grid place-items-center p-4">
      <button type="button" aria-label="Close" tabIndex={-1} className="absolute inset-0 cursor-default bg-[rgba(15,23,42,0.45)]" onClick={() => !busy && onClose()} />
      <div
        ref={boxRef}
        data-task-dialog="1"
        role="dialog"
        aria-modal="true"
        aria-label={label}
        style={{ maxWidth: width }}
        className={`relative flex max-h-[calc(100vh-32px)] w-full flex-col overflow-hidden rounded-2xl bg-white shadow-[0_12px_32px_rgba(15,23,42,0.18)] ${danger ? "border-t-4 border-[#DC2626]" : ""}`}
      >
        {header ?? (
          <div className="flex items-start justify-between gap-3 px-6 pb-2 pt-5">
            <h2 className="m-0 text-lg font-bold text-[#0F172A]">{title}</h2>
            <button type="button" aria-label="Close" onClick={onClose} disabled={busy} className="rounded-lg p-1 text-[#64748B] hover:bg-[#F1F5F9]">
              <X size={18} aria-hidden="true" />
            </button>
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-6 pb-4 pt-2">{children}</div>
        {footer ? <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#E2E8F0] px-6 py-3.5">{footer}</div> : null}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirm,
  danger,
  onCancel,
  onConfirm,
}: {
  title: string;
  body: ReactNode;
  confirm: string;
  danger?: boolean;
  onCancel: () => void;
  onConfirm: () => Promise<void> | void;
}) {
  const { busy, run } = useOnce();
  return (
    <Dialog
      label={title}
      title={title}
      onClose={onCancel}
      busy={busy}
      width={420}
      footer={
        <>
          <button type="button" className={BTN_SECONDARY} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" autoFocus className={danger ? BTN_DANGER : BTN_PRIMARY} disabled={busy} onClick={() => run(async () => onConfirm())}>
            {confirm}
          </button>
        </>
      }
    >
      <div className="text-[#334155]">{body}</div>
    </Dialog>
  );
}

/** A radio list that closes on pick (the Flutter filter dialogs). */
export function ChoiceDialog<T extends string>({
  title,
  options,
  value,
  onPick,
  onClose,
}: {
  title: string;
  options: [T | null, string][];
  value: T | null;
  onPick: (v: T | null) => void;
  onClose: () => void;
}) {
  return (
    <Dialog label={title} title={title} onClose={onClose} width={360}>
      <div role="radiogroup" className="flex flex-col">
        {options.map(([v, label]) => (
          <label key={label} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-[#F8FAFC]">
            <input
              type="radio"
              name={title}
              checked={value === v}
              onChange={() => {
                onPick(v);
                onClose();
              }}
              className="h-4 w-4 accent-[#0386FF]"
            />
            {label}
          </label>
        ))}
      </div>
    </Dialog>
  );
}

export function Spinner({ label, small }: { label?: string; small?: boolean }) {
  return (
    <div role="status" className={`flex items-center justify-center gap-3 text-sm text-[#64748B] ${small ? "p-2" : "p-12"}`}>
      <span className={`${small ? "h-4 w-4" : "h-6 w-6"} animate-spin rounded-full border-2 border-[#CBD5E1] border-t-[#0386FF]`} aria-hidden="true" />
      {label}
    </div>
  );
}

export function Initials({ name, size = 28, title }: { name: string; size?: number; title?: string }) {
  return (
    <span
      title={title ?? name}
      className="inline-grid shrink-0 place-items-center rounded-full border-2 border-white bg-[#DBEAFE] font-bold text-[#1D4ED8]"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initialsOf(name)}
    </span>
  );
}

export function Pill({ color, children, solid }: { color: string; children: ReactNode; solid?: boolean }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold"
      style={solid ? { background: color, color: "white" } : { background: `${color}1A`, color }}
    >
      {children}
    </span>
  );
}
