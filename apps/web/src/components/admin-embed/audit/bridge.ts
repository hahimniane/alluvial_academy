"use client";

import { useEffect, useRef } from "react";

/**
 * Messages between this page and the Flutter frame around it
 * (lib/features/audit/screens/admin_audit_web_frame_web.dart). Same origin
 * only; the frame id from `?frame=` tells the frame the message is for it.
 */
export const AUDIT_BRIDGE_SOURCE = "alluwal-admin-audit";

export type FlutterAction =
  | { type: "close" }
  | { type: "generateTeachers"; yearMonth: string }
  | { type: "generateLeaders"; yearMonth: string }
  | { type: "refreshTeachers"; yearMonth: string; teacherIds: string[] }
  | { type: "exportExcel"; auditIds: string[]; months: string[]; allTime: boolean; yearMonth: string }
  | { type: "reviewMode"; auditIds: string[]; months: string[]; allTime: boolean }
  | { type: "review"; auditId: string }
  | { type: "editEvaluation"; auditId: string }
  | { type: "openDetail"; auditId: string; tab: number }
  | { type: "dispute"; auditId: string; readOnly: boolean }
  | { type: "openChat"; auditId: string }
  | { type: "openLeaderEvaluation"; auditId: string }
  | { type: "openSubmissions"; teacherId: string; yearMonth: string };

export type FlutterEvent = { type: "reload"; changed?: boolean } | { type: "reloadLeaders" } | { type: "generating"; value: boolean };

function frameId(): string {
  return new URLSearchParams(window.location.search).get("frame") ?? "";
}

/** Whether a Flutter frame is around the page (only then do Flutter actions work). */
export function hasFlutterFrame(): boolean {
  return typeof window !== "undefined" && window.parent !== window && frameId() !== "";
}

export function askFlutter(action: FlutterAction): void {
  if (!hasFlutterFrame()) return;
  window.parent.postMessage({ source: AUDIT_BRIDGE_SOURCE, frame: frameId(), ...action }, window.location.origin);
}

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
      if (!data || data.source !== AUDIT_BRIDGE_SOURCE) return;
      if (data.type === "reload") handler.current({ type: "reload", changed: data.changed === true });
      else if (data.type === "reloadLeaders") handler.current({ type: "reloadLeaders" });
      else if (data.type === "generating") handler.current({ type: "generating", value: data.value === true });
    };
    window.addEventListener("message", listen);
    return () => window.removeEventListener("message", listen);
  }, []);
}

/** Saves text as a CSV download (Flutter: Blob + anchor). */
export function downloadCsv(text: string, filename: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}
