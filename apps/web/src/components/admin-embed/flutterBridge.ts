"use client";

/**
 * Requests from an embedded admin page to the Flutter frame around it
 * (lib/core/web_cutover/admin_web_page_frame_web.dart, parsed by
 * AdminWebScreens.parse). Some Flutter screens push another screen full
 * screen; the embedded page asks the frame to push it the same way.
 *
 * The frame passes its own id as `?frame=`; without it (an older Flutter build)
 * there is nobody to ask and the request reports false.
 */

export const FLUTTER_BRIDGE_SOURCE = "alluwal-admin-page";

function frameId(): string | null {
  if (typeof window === "undefined") return null;
  return new URLSearchParams(window.location.search).get("frame");
}

function post(message: Record<string, unknown>): boolean {
  const frame = frameId();
  if (!frame || !window.parent || window.parent === window) return false;
  window.parent.postMessage({ source: FLUTTER_BRIDGE_SOURCE, frame, ...message }, window.location.origin);
  return true;
}

/** Ask Flutter to push one of the screens the dashboard entry named, full screen. */
export function openFlutterScreen(screen: string, params: Record<string, string> = {}): boolean {
  return post({ type: "open", screen, params });
}

/** Ask Flutter to pop the full-screen route this page is shown in. */
export function closeFlutterRoute(): boolean {
  return post({ type: "close" });
}
