"use client";

import { useEffect, type ReactNode } from "react";

/** Flutter's showDialog: a dimmed barrier that closes on tap or Esc, and a Material 3 AlertDialog card. */
export function Modal({
  onDismiss,
  title,
  children,
  actions,
  width = "max-w-[560px]",
  radius = "rounded-[28px]",
}: {
  onDismiss: () => void;
  title: ReactNode;
  children: ReactNode;
  actions: ReactNode;
  width?: string;
  radius?: string;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onDismiss();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onDismiss]);
  return (
    <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onMouseDown={(e) => e.target === e.currentTarget && onDismiss()}>
      <section role="dialog" aria-modal="true" className={`flex max-h-[90vh] w-full ${width} flex-col ${radius} bg-[#E4E5EA] p-6 shadow-2xl`}>
        <h2 className="text-2xl font-normal text-[#1D1B20]">{title}</h2>
        <div className="mt-4 min-h-0 flex-1 overflow-y-auto">{children}</div>
        <div className="mt-6 flex flex-wrap items-center justify-end gap-2">{actions}</div>
      </section>
    </div>
  );
}

export function Spinner({ size = 16, className = "border-current" }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden
      className={`inline-block shrink-0 animate-spin rounded-full border-2 border-t-transparent ${className}`}
      style={{ width: size, height: size }}
    />
  );
}

/** Material TextButton. Buttons use Flutter's desktop (compact) density: 32 px tall. */
export function TextBtn({ children, onClick, disabled, color = "#0386FF" }: { children: ReactNode; onClick: () => void; disabled?: boolean; color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-8 items-center gap-2 rounded-full px-3 text-sm font-medium hover:bg-black/5 disabled:opacity-40"
      style={{ color }}
    >
      {children}
    </button>
  );
}

/** Material FilledButton. */
export function FilledBtn({ children, onClick, disabled, color = "#0386FF" }: { children: ReactNode; onClick: () => void; disabled?: boolean; color?: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="inline-flex min-h-8 items-center justify-center gap-2 rounded-full px-6 text-sm font-medium text-white has-[svg]:pl-4 disabled:bg-[#1D1B20]/10 disabled:text-[#1D1B20]/40"
      style={disabled ? undefined : { backgroundColor: color }}
    >
      {children}
    </button>
  );
}

/** Material OutlinedButton. */
export function OutlinedBtn({
  children,
  onClick,
  disabled,
  color = "#0386FF",
  className = "",
}: {
  children: ReactNode;
  onClick: () => void;
  disabled?: boolean;
  color?: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex min-h-8 items-center justify-center gap-2 rounded-full border px-6 text-sm font-medium has-[svg]:pl-4 hover:bg-black/[0.03] disabled:border-[#1D1B20]/10 disabled:text-[#1D1B20]/40 ${className}`}
      style={disabled ? undefined : { color, borderColor: color }}
    >
      {children}
    </button>
  );
}

/** Material Switch (M3 look). */
export function MaterialSwitch({
  checked,
  onChange,
  disabled,
  label,
  color = "#0386FF",
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
  color?: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-8 w-[52px] shrink-0 items-center rounded-full border-2 transition-colors disabled:opacity-40 ${checked ? "" : "border-[#79747E] bg-[#E6E0E9]"}`}
      style={checked ? { backgroundColor: color, borderColor: color } : undefined}
    >
      <span
        className={`absolute rounded-full transition-all ${checked ? "left-[22px] h-6 w-6 bg-white" : "left-[6px] h-4 w-4 bg-[#79747E]"}`}
      />
    </button>
  );
}

/**
 * The app theme's text field: white fill, light grey 12 px outline, 2 px blue
 * when focused, and a label that sits inside until the field is focused or
 * filled. The control passed in must use FIELD and carry a placeholder (" " if
 * there is no hint), and come before nothing else inside.
 */
export const FIELD =
  "peer block w-full rounded-xl border border-[#E5E7EB] bg-white px-3 text-sm text-[#1D1B20] outline-none placeholder:text-transparent focus:border-2 focus:border-[#0386FF] focus:px-[11px] focus:placeholder:text-[#49454F]";

export function ThemedField({ label, error = false, children }: { label: string; error?: boolean; children: ReactNode }) {
  // Like Flutter, the resting label is centred even in a multi-line field.
  const rest = "top-1/2 -translate-y-1/2";
  return (
    <label className={`relative block ${error ? "[&>*:first-child]:border-[#B3261E]" : ""}`}>
      {children}
      <span
        className={`pointer-events-none absolute left-3 ${rest} rounded px-1 text-sm transition-all peer-focus:top-0 peer-focus:-translate-y-1/2 peer-focus:bg-white peer-focus:text-xs peer-[:not(:placeholder-shown)]:top-0 peer-[:not(:placeholder-shown)]:-translate-y-1/2 peer-[:not(:placeholder-shown)]:bg-white peer-[:not(:placeholder-shown)]:text-xs ${error ? "text-[#B3261E]" : "text-[#49454F] peer-focus:text-[#0386FF]"}`}
      >
        {label}
      </span>
    </label>
  );
}
