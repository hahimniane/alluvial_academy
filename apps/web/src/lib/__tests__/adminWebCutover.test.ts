import test from "node:test";
import assert from "node:assert/strict";
import { ADMIN_CUTOVER_DOCS, adminCutoverAllows, flutterAppLocale } from "../adminWebCutover.ts";

test("switch fails closed", () => {
  assert.equal(adminCutoverAllows(null, "u1"), false);
  assert.equal(adminCutoverAllows(undefined, "u1"), false);
  assert.equal(adminCutoverAllows({}, "u1"), false);
  assert.equal(adminCutoverAllows({ mode: "off", adminIds: ["u1"] }, "u1"), false);
  assert.equal(adminCutoverAllows({ mode: "sideways" }, "u1"), false);
  assert.equal(adminCutoverAllows({ mode: "all" }, ""), false);
  assert.equal(adminCutoverAllows({ mode: "allowlist", adminIds: "u1" }, "u1"), false);
  assert.equal(adminCutoverAllows({ mode: "allowlist", adminIds: ["u2"] }, "u1"), false);
});

test("switch opens for all or for a listed admin", () => {
  assert.equal(adminCutoverAllows({ mode: " ALL " }, "u1"), true);
  assert.equal(adminCutoverAllows({ mode: "Allowlist", adminIds: ["u2", "u1"] }, "u1"), true);
});

test("each screen has its own switch, matching the Dart ids", () => {
  assert.deepEqual(Object.values(ADMIN_CUTOVER_DOCS).sort(), [
    "admin_audit_web_cutover",
    "admin_bayanah_web_cutover",
    "admin_chat_web_cutover",
    "admin_class_recordings_web_cutover",
    "admin_curriculum_books_web_cutover",
    "admin_decision_history_web_cutover",
    "admin_home_web_cutover",
    "admin_no_show_alerts_web_cutover",
    "admin_public_site_cms_web_cutover",
    "admin_quiz_review_web_cutover",
    "admin_send_notification_web_cutover",
    "admin_settings_web_cutover",
    "admin_student_attendance_web_cutover",
    "admin_student_progress_web_cutover",
    "admin_surah_podcasts_web_cutover",
    "admin_timesheet_review_web_cutover",
    "admin_zoom_web_cutover",
  ]);
});

test("page follows the Flutter app's language", () => {
  assert.equal(flutterAppLocale("fr", '"en"', "en-US"), "fr");
  assert.equal(flutterAppLocale("", '"fr"', "en-US"), "fr");
  assert.equal(flutterAppLocale(undefined, "fr", "en-US"), "fr");
  assert.equal(flutterAppLocale(null, '"ar"', "fr-FR"), "en");
  assert.equal(flutterAppLocale(null, null, "fr-CA"), "fr");
  assert.equal(flutterAppLocale(null, null, "de-DE"), "en");
  assert.equal(flutterAppLocale(null, null, undefined), "en");
});
