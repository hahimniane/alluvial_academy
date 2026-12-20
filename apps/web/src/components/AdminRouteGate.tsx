"use client";

import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { FlutterRedirect } from "@/components/FlutterRedirect";

/**
 * /admin/ is the admin console; the routes listed here are the pages it shows
 * in its content area. Anything else under /admin/ forwards to the Flutter app.
 */
const NATIVE_ADMIN_PREFIXES = ["/admin/shifts", "/admin/student-applicants", "/admin/finance", "/admin/users", "/admin/teacher-applicants", "/admin/tasks", "/admin/all-submissions", "/admin/form-builder", "/admin/public-site-cms", "/admin/curriculum-books", "/admin/decision-history", "/admin/no-show-alerts", "/admin/notifications", "/admin/timesheets", "/admin/student-progress", "/admin/student-attendance", "/admin/recordings", "/admin/surah-podcasts", "/admin/home", "/admin/chat", "/admin/quiz-review", "/admin/bayanah", "/admin/settings", "/admin/audits", "/admin/classes"];

export function AdminRouteGate({ children }: { children: ReactNode }) {
  const pathname = usePathname() ?? "";
  const isNative = /^\/admin\/?$/.test(pathname) || NATIVE_ADMIN_PREFIXES.some((prefix) => pathname.startsWith(prefix));
  if (!isNative) return <FlutterRedirect />;
  return <>{children}</>;
}
