/**
 * The staged switches that move one admin screen at a time from the Flutter
 * web app to this site, embedded in the Flutter dashboard's content area.
 * Mirrors lib/core/web_cutover/admin_web_cutover.dart.
 *
 * settings/<id> { mode: off | allowlist | all, adminIds: [uid, …] }.
 * A missing document, an unknown mode or any error keeps the admin on Flutter.
 */

type Data = Record<string, unknown>;

export const ADMIN_CUTOVER_COLLECTION = "settings";

export const ADMIN_CUTOVER_DOCS = {
  publicSiteCms: "admin_public_site_cms_web_cutover",
  curriculumBooks: "admin_curriculum_books_web_cutover",
  decisionHistory: "admin_decision_history_web_cutover",
  noShowAlerts: "admin_no_show_alerts_web_cutover",
  sendNotification: "admin_send_notification_web_cutover",
  timesheetReview: "admin_timesheet_review_web_cutover",
  studentProgress: "admin_student_progress_web_cutover",
  studentAttendance: "admin_student_attendance_web_cutover",
  classRecordings: "admin_class_recordings_web_cutover",
  surahPodcasts: "admin_surah_podcasts_web_cutover",
  adminHome: "admin_home_web_cutover",
  chat: "admin_chat_web_cutover",
  quizReview: "admin_quiz_review_web_cutover",
  bayanah: "admin_bayanah_web_cutover",
  settings: "admin_settings_web_cutover",
  audit: "admin_audit_web_cutover",
  zoom: "admin_zoom_web_cutover",
} as const;

export type AdminCutoverScreen = keyof typeof ADMIN_CUTOVER_DOCS;

/** Fails closed. Mirrors AdminWebCutover.allows in Dart. */
export function adminCutoverAllows(data: Data | null | undefined, uid: string): boolean {
  if (!data || !uid) return false;
  const mode = String(data.mode ?? "off").trim().toLowerCase();
  if (mode === "all") return true;
  if (mode !== "allowlist") return false;
  const ids = data.adminIds;
  return Array.isArray(ids) && ids.map(String).includes(uid);
}

/**
 * The language the Flutter app around the frame is showing: the account's
 * language_preference when set (the Flutter app adopts it after sign-in), else
 * the device choice it saved (SharedPreferences on the web is localStorage
 * `flutter.language_code`, JSON-encoded), else the browser language. Only
 * English and French exist there.
 */
export function flutterAppLocale(
  profileLanguage: unknown,
  storedFlutterValue: string | null | undefined,
  browserLanguage: string | null | undefined,
): "en" | "fr" {
  const pick = (value: unknown): "en" | "fr" | null => {
    if (typeof value !== "string") return null;
    const code = value.trim().toLowerCase();
    if (!code) return null;
    return code.startsWith("fr") ? "fr" : code.startsWith("en") ? "en" : null;
  };
  const profile = pick(profileLanguage);
  if (profile) return profile;
  if (storedFlutterValue) {
    let decoded: unknown = storedFlutterValue;
    try {
      decoded = JSON.parse(storedFlutterValue);
    } catch {
      // Stored raw.
    }
    const saved = typeof decoded === "string" ? decoded.trim().toLowerCase() : "";
    if (saved) return saved === "fr" ? "fr" : "en";
  }
  return pick(browserLanguage) === "fr" ? "fr" : "en";
}
