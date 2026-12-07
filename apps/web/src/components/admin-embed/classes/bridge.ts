"use client";

import { useEffect, useRef } from "react";
import type { TeacherPick } from "@/lib/adminClasses";

/**
 * Messages between this page and the Flutter frame around it
 * (lib/features/zoom/screens/admin_zoom_web_frame_web.dart). Same origin
 * only; the frame id from `?frame=` tells the frame the message is for it.
 */
export const CLASSES_BRIDGE_SOURCE = "alluwal-admin-classes";

export type FlutterAction =
  | { type: "join"; shiftId: string }
  | { type: "openRecordings" }
  | { type: "pickTeacher"; selectedId: string }
  | { type: "pickDateRange"; start: number | null; end: number | null };

export type FlutterEvent =
  | { type: "teachersLoaded" }
  | { type: "teacherPicked"; teacher: TeacherPick }
  | { type: "dateRangePicked"; start: number; end: number; label: string };

function frameId(): string {
  return new URLSearchParams(window.location.search).get("frame") ?? "";
}

/** Whether a Flutter frame is around the page (only then do Flutter actions work). */
export function hasFlutterFrame(): boolean {
  return typeof window !== "undefined" && window.parent !== window && frameId() !== "";
}

export function askFlutter(action: FlutterAction): boolean {
  if (!hasFlutterFrame()) return false;
  window.parent.postMessage({ source: CLASSES_BRIDGE_SOURCE, frame: frameId(), ...action }, window.location.origin);
  return true;
}

const text = (v: unknown) => (typeof v === "string" ? v : "");

/** Listens for what the Flutter frame tells the page. */
export function useFlutterEvents(onEvent: (event: FlutterEvent) => void): void {
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  }, [onEvent]);
  useEffect(() => {
    const listen = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const data = e.data as Record<string, unknown> | null;
      if (!data || data.source !== CLASSES_BRIDGE_SOURCE) return;
      if (data.type === "teachersLoaded") handler.current({ type: "teachersLoaded" });
      else if (data.type === "teacherPicked" && data.teacher && typeof data.teacher === "object") {
        const t = data.teacher as Record<string, unknown>;
        handler.current({ type: "teacherPicked", teacher: { id: text(t.id), email: text(t.email), firstName: text(t.firstName), lastName: text(t.lastName) } });
      } else if (data.type === "dateRangePicked" && typeof data.start === "number" && typeof data.end === "number") {
        handler.current({ type: "dateRangePicked", start: data.start, end: data.end, label: text(data.label) });
      }
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
}

/**
 * The Flutter page's address (the guest link is built from it, as Flutter's
 * JoinLinkService does from Uri.base). Same origin, so the parent is readable;
 * the app's own path otherwise.
 */
export function flutterHref(): string {
  try {
    if (window.parent !== window) return window.parent.location.href;
  } catch {
    // Not readable.
  }
  return `${window.location.origin}/app/`;
}

/** The browser window's width, which Flutter's MediaQuery measures (not the frame's). */
export function flutterWindowWidth(): number {
  try {
    if (window.parent !== window) return window.parent.innerWidth;
  } catch {
    // Not readable.
  }
  return window.innerWidth;
}
