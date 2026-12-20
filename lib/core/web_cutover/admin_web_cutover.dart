import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart' show kIsWeb, visibleForTesting;

import '../utils/app_logger.dart';

/// The staged switches that move one admin screen at a time from this Flutter
/// web app to the Next.js site (embedded in the dashboard's content area).
///
/// Each screen has its own document, so each move can be widened, narrowed or
/// undone on its own without shipping an app build:
///
/// ```
/// settings/<docId>
///   mode: 'off' | 'allowlist' | 'all'
///   adminIds: [uid, ...]   // used when mode == 'allowlist'
/// ```
///
/// Only the web build ever switches. The Next.js pages read the same documents
/// (`apps/web/src/lib/adminWebCutover.ts` adminCutoverAllows) and also fail
/// closed.
class AdminWebCutover {
  AdminWebCutover._();

  static const String collection = 'settings';

  /// Admin → Website → Public Site CMS (dashboard cases 2 and 28).
  static const String publicSiteCms = 'admin_public_site_cms_web_cutover';

  /// Curriculum Books (dashboard case 30).
  static const String curriculumBooks = 'admin_curriculum_books_web_cutover';

  /// Decision History (dashboard case 37).
  static const String decisionHistory = 'admin_decision_history_web_cutover';

  /// Class Presence / No-Show Alerts (dashboard case 32).
  static const String noShowAlerts = 'admin_no_show_alerts_web_cutover';

  /// Send Notification (dashboard case 15).
  static const String sendNotification = 'admin_send_notification_web_cutover';

  /// Timesheet Review (dashboard case 7).
  static const String timesheetReview = 'admin_timesheet_review_web_cutover';
  /// The admin home, where admins land after login (dashboard case 0).
  static const String adminHome = 'admin_home_web_cutover';

  /// Student Progress (dashboard case 25; the student menu's Progress item).
  static const String studentProgress = 'admin_student_progress_web_cutover';

  /// Student Attendance (dashboard case 34).
  static const String studentAttendance =
      'admin_student_attendance_web_cutover';

  /// Class Recordings (dashboard case 26; teachers, students and parents
  /// reach it too).
  static const String classRecordings = 'admin_class_recordings_web_cutover';

  /// Surah Podcasts (dashboard case 27; teachers and students reach it too).
  static const String surahPodcasts = 'admin_surah_podcasts_web_cutover';
  /// Audits: teacher and leader audits (dashboard case 19).
  static const String audit = 'admin_audit_web_cutover';

  /// Chat (dashboard case 5).
  static const String chat = 'admin_chat_web_cutover';

  /// Quiz Review (dashboard case 35).
  static const String quizReview = 'admin_quiz_review_web_cutover';

  /// Bayanah Live (dashboard case 38).
  static const String bayanah = 'admin_bayanah_web_cutover';

  /// Settings (dashboard case 18).
  static const String settings = 'admin_settings_web_cutover';

  /// Classes (dashboard case 12; teachers and students reach it too).
  static const String zoom = 'admin_zoom_web_cutover';

  /// The console itself: menu, top bar and account menu (/admin/).
  static const String shell = 'admin_shell_web_cutover';

  static final Map<String, bool> _cache = {};

  /// Whether [adminId] gets the Next.js page behind [docId] on this device.
  ///
  /// Fails closed: off the web, an empty uid, a missing document, any error or
  /// an unknown mode keeps the Flutter screen. The answer is remembered per
  /// switch and admin until [reset] (in practice, until the page reloads).
  static Future<bool> shouldUseWebPage(String docId, String adminId) async {
    if (!kIsWeb || adminId.isEmpty || docId.isEmpty) return false;
    final key = '$docId|$adminId';
    final cached = _cache[key];
    if (cached != null) return cached;
    try {
      final snap = await FirebaseFirestore.instance
          .collection(collection)
          .doc(docId)
          .get(const GetOptions(source: Source.server));
      return _cache[key] = allows(snap.data(), adminId);
    } catch (e) {
      AppLogger.debug('AdminWebCutover($docId): staying on Flutter ($e)');
      return _cache[key] = false;
    }
  }

  /// The decision itself, separate from the read so it can be tested.
  @visibleForTesting
  static bool allows(Map<String, dynamic>? data, String adminId) {
    if (data == null || adminId.isEmpty) return false;
    final mode = (data['mode'] ?? 'off').toString().trim().toLowerCase();
    if (mode == 'all') return true;
    if (mode != 'allowlist') return false;
    final ids = data['adminIds'];
    return ids is List && ids.map((e) => e.toString()).contains(adminId);
  }

  /// Forget every cached decision.
  static void reset() => _cache.clear();
}
