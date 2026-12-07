"use client";

import { Loader2, Save, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Dialog } from "@/components/admin-submissions/ui";
import { tr } from "@/lib/i18n";
import type { SnackTone } from "../ui";

/** PublicSiteCmsTheme. */
export const C = {
  bg: "#F1F4F8",
  surface: "#FFFFFF",
  border: "rgba(0,0,0,0.08)",
  borderStrong: "rgba(0,0,0,0.133)",
  text: "#0F172A",
  text2: "#64748B",
  text3: "#94A3B8",
  navy: "#001E4E",
};

export type Say = (text: string, tone?: SnackTone) => void;

export const INPUT =
  "w-full rounded-[14px] border border-black/[0.08] bg-[#F1F4F8] px-3 py-3 text-sm text-[#0F172A] outline-none placeholder:text-[#94A3B8] focus:border-[#001E4E] focus:ring-1 focus:ring-[#001E4E]";
export const BTN_NAVY =
  "inline-flex items-center justify-center gap-2 rounded-[14px] bg-[#001E4E] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#0A2A63] disabled:cursor-not-allowed disabled:opacity-60";
export const BTN_OUTLINE =
  "inline-flex items-center justify-center gap-2 rounded-full border border-[#CBD5E1] bg-white px-4 py-2.5 text-sm font-semibold text-[#001E4E] hover:bg-[#F8FAFC] disabled:cursor-not-allowed disabled:opacity-60";
export const BTN_TONAL =
  "inline-flex items-center justify-center gap-2 rounded-full bg-[#DCE3F0] px-4 py-2 text-sm font-semibold text-[#001E4E] hover:bg-[#CDD6E8] disabled:cursor-not-allowed disabled:opacity-60";
export const BTN_TEXT = "rounded-full px-3 py-2 text-sm font-semibold text-[#001E4E] hover:bg-[#EEF2F8] disabled:opacity-50";
export const CARD = "rounded-[20px] border border-black/[0.08] bg-white shadow-[0_4px_16px_rgba(0,0,0,0.05)]";

export function Spin({ size = 18, light }: { size?: number; light?: boolean }) {
  return <Loader2 size={size} className={`animate-spin ${light ? "text-white" : "text-[#001E4E]"}`} aria-hidden />;
}

/** A labelled field like Flutter's outlined, filled InputDecoration. */
export function Field({ label, helper, children }: { label: string; helper?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[13px] font-medium text-[#64748B]">{label}</span>
      {children}
      {helper ? <span className="mt-1 block text-xs leading-tight text-[#94A3B8]">{helper}</span> : null}
    </label>
  );
}

/** The sticky save bar under the Pricing, Social and Landing tabs. */
export function SaveBar({ label, saving, onSave }: { label: string; saving: boolean; onSave: () => void }) {
  return (
    <div className="border-t border-black/[0.133] bg-white py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.06)]">
      <button type="button" className={`${BTN_NAVY} w-full py-3.5 text-[15px]`} disabled={saving} onClick={onSave}>
        {saving ? <Spin size={20} light /> : <Save size={20} aria-hidden />}
        {label}
      </button>
    </div>
  );
}

export function ConfirmDialog({ title, body, onCancel, onConfirm }: { title: string; body: string; onCancel: () => void; onConfirm: () => void }) {
  return (
    <Dialog
      title={title}
      onClose={onCancel}
      footer={
        <>
          <button type="button" className={BTN_TEXT} onClick={onCancel}>
            {tr("Cancel")}
          </button>
          <button type="button" className={BTN_NAVY} onClick={onConfirm}>
            {tr("Delete")}
          </button>
        </>
      }
    >
      <p className="whitespace-pre-wrap px-5 py-4 text-sm text-[#334155]">{body}</p>
    </Dialog>
  );
}

/** An image that falls back to `fallback` when it fails to load (Image.network errorBuilder). */
export function SafeImage({ src, alt, className, fallback }: { src: string; alt: string; className?: string; fallback: ReactNode }) {
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  if (failedSrc === src) return <>{fallback}</>;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={alt} className={className} onError={() => setFailedSrc(src)} />;
}

/** Opens the browser's file picker for one image. */
export function useImagePicker(onFile: (file: File) => void) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const input = (
    <input
      ref={inputRef}
      type="file"
      accept="image/*"
      className="hidden"
      onChange={(e) => {
        const file = e.target.files?.[0];
        e.target.value = "";
        if (file) onFile(file);
      }}
    />
  );
  return { input, open: () => inputRef.current?.click() };
}

/** ImageUploadZone: URL field, preview (or hint), and an upload button. */
export function ImageUploadZone({
  title,
  url,
  onUrl,
  busy,
  disabled,
  onFile,
  actionLabel,
}: {
  title: string;
  url: string;
  onUrl: (url: string) => void;
  busy: boolean;
  disabled?: boolean;
  onFile: (file: File) => void;
  actionLabel?: string;
}) {
  const picker = useImagePicker(onFile);
  const trimmed = url.trim();
  const hint = <p className="px-4 py-4 text-center text-[13px] leading-snug text-[#94A3B8]">{tr("No image yet. Paste a URL or tap Upload.")}</p>;
  return (
    <div className="rounded-[20px] border border-black/[0.08] bg-white p-4">
      <p className="text-[15px] font-semibold text-[#0F172A]">{title}</p>
      <input
        className={`${INPUT} mt-2.5 text-[13px]`}
        type="url"
        value={url}
        placeholder="https://…"
        aria-label={title}
        autoCorrect="off"
        onChange={(e) => onUrl(e.target.value)}
      />
      <div className="mt-3 grid min-h-[120px] max-h-[200px] place-items-center overflow-hidden rounded-[14px] border border-black/[0.08] bg-[#F1F4F8]">
        {trimmed ? <SafeImage key={trimmed} src={trimmed} alt="" className="max-h-[198px] w-full object-contain" fallback={hint} /> : hint}
      </div>
      {picker.input}
      <button type="button" className={`${BTN_NAVY} mt-2.5 w-full`} disabled={busy} onClick={() => !disabled && picker.open()}>
        {busy ? <Spin size={16} light /> : <Upload size={20} aria-hidden />}
        {actionLabel ?? tr("Upload image")}
      </button>
    </div>
  );
}

/**
 * Width of the whole browser window. Flutter decides its layout from
 * MediaQuery (the window), not from the content area the page is framed in,
 * so the frame reads its parent window when it can.
 */
export function useWindowWidth(): number {
  const read = () => {
    if (typeof window === "undefined") return 1280;
    try {
      return window.top?.innerWidth ?? window.innerWidth;
    } catch {
      return window.innerWidth;
    }
  };
  const [width, setWidth] = useState(read);
  useEffect(() => {
    const update = () => setWidth(read());
    update();
    window.addEventListener("resize", update);
    let top: Window | null = null;
    try {
      top = window.top && window.top !== window ? window.top : null;
      top?.addEventListener("resize", update);
    } catch {
      top = null;
    }
    return () => {
      window.removeEventListener("resize", update);
      try {
        top?.removeEventListener("resize", update);
      } catch {
        // Cross-origin parent: nothing to remove.
      }
    };
  }, []);
  return width;
}

/** Width of an element (LayoutBuilder constraints). Pass the returned callback as `ref`. */
export function useElementWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [element, setElement] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver((entries) => setWidth(entries[0]?.contentRect.width ?? 0));
    observer.observe(element);
    setWidth(element.getBoundingClientRect().width);
    return () => observer.disconnect();
  }, [element]);
  return [setElement, width];
}
