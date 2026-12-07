"use client";

import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { tr } from "@/lib/i18n";

export type Toast = { text: string; tone: "ok" | "error" | "info" } | null;

const escapeStack: Array<{ current: () => void }> = [];

/** Escape closes only the top-most open layer, like a Flutter dialog over a dialog. */
export function useEscape(onClose: () => void, enabled = true) {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    if (!enabled) return;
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
  }, [enabled]);
}

/**
 * A modal. `dismissible` false keeps an outside click from closing it (the
 * edit dialog, like Flutter's barrierDismissible: false).
 */
export function Dialog({
  title,
  onClose,
  children,
  footer,
  width = "max-w-md",
  header = "plain",
  dismissible = true,
}: {
  title: ReactNode;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  width?: string;
  header?: "plain" | "purple";
  dismissible?: boolean;
}) {
  useEscape(onClose);
  const purple = header === "purple";
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4" onMouseDown={(e) => dismissible && e.target === e.currentTarget && onClose()}>
      <section role="dialog" aria-modal="true" className={`flex max-h-[90vh] w-full ${width} flex-col overflow-hidden rounded-lg bg-white shadow-xl`}>
        <header className={`flex items-center gap-3 px-5 py-4 ${purple ? "bg-[#673AB7] text-white" : "border-b border-[#E5E7EB] text-[#1F2937]"}`}>
          <h2 className={`min-w-0 flex-1 truncate font-semibold ${purple ? "text-lg" : "text-base"}`}>{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={tr("Close")}
            className={`grid h-8 w-8 place-items-center rounded-full ${purple ? "hover:bg-white/15" : "text-[#6B7280] hover:bg-[#F3F4F6]"}`}
          >
            <X size={18} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
        {footer ? <footer className="flex items-center justify-end gap-3 border-t border-[#E5E7EB] px-5 py-4">{footer}</footer> : null}
      </section>
    </div>
  );
}

export function ConfirmDialog({
  title,
  body,
  confirmLabel,
  danger = false,
  onConfirm,
  onCancel,
}: {
  title: string;
  body: string;
  confirmLabel: string;
  danger?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      footer={
        <>
          <TextButton onClick={onCancel}>{tr("Cancel")}</TextButton>
          <TextButton onClick={onConfirm} danger={danger}>
            {confirmLabel}
          </TextButton>
        </>
      }
    >
      <p className="px-5 py-4 text-sm leading-6 text-[#374151]">{body}</p>
    </Dialog>
  );
}

export function TextButton({ children, onClick, danger = false, disabled = false }: { children: ReactNode; onClick: () => void; danger?: boolean; disabled?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`rounded-md px-3 py-2 text-sm font-semibold disabled:opacity-50 ${danger ? "text-[#DC2626] hover:bg-[#FEF2F2]" : "text-[#673AB7] hover:bg-[#F5F3FF]"}`}
    >
      {children}
    </button>
  );
}

export function PrimaryButton({ children, onClick, disabled = false, color = "#673AB7", busy = false }: { children: ReactNode; onClick: () => void; disabled?: boolean; color?: string; busy?: boolean }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled || busy}
      style={{ backgroundColor: color }}
      className="inline-flex min-w-[72px] items-center justify-center gap-2 rounded-md px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60"
    >
      {busy ? <Spinner light /> : children}
    </button>
  );
}

export function Spinner({ size = 16, light = false }: { size?: number; light?: boolean }) {
  return (
    <span
      className={`inline-block animate-spin rounded-full border-2 ${light ? "border-white/40 border-t-white" : "border-[#DDD6FE] border-t-[#673AB7]"}`}
      style={{ width: size, height: size }}
      aria-hidden
    />
  );
}

export function ToastView({ toast }: { toast: Toast }) {
  if (!toast) return null;
  const bg = toast.tone === "ok" ? "bg-[#16A34A]" : toast.tone === "error" ? "bg-[#DC2626]" : "bg-[#323232]";
  return (
    <div role="status" className={`fixed bottom-6 left-1/2 z-[70] max-w-[90vw] -translate-x-1/2 rounded-md px-4 py-3 text-sm font-medium text-white shadow-lg ${bg}`}>
      {toast.text}
    </div>
  );
}
