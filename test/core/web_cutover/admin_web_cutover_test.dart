import 'package:alluwalacademyadmin/core/web_cutover/admin_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AdminWebCutover.allows (fails closed)', () {
    test('no document keeps every admin on the Flutter screen', () {
      expect(AdminWebCutover.allows(null, 'a1'), isFalse);
      expect(AdminWebCutover.allows({}, 'a1'), isFalse);
    });

    test('off, unknown or missing mode keeps admins on Flutter', () {
      expect(
          AdminWebCutover.allows({
            'mode': 'off',
            'adminIds': ['a1']
          }, 'a1'),
          isFalse);
      expect(AdminWebCutover.allows({'mode': 'everyone'}, 'a1'), isFalse);
      expect(
          AdminWebCutover.allows({
            'adminIds': ['a1']
          }, 'a1'),
          isFalse);
    });

    test('allowlist moves only the named admins', () {
      final data = {
        'mode': 'allowlist',
        'adminIds': ['a1', 'a2']
      };
      expect(AdminWebCutover.allows(data, 'a1'), isTrue);
      expect(AdminWebCutover.allows(data, 'a3'), isFalse);
      expect(AdminWebCutover.allows({'mode': 'allowlist'}, 'a1'), isFalse);
      expect(
          AdminWebCutover.allows({'mode': 'allowlist', 'adminIds': 'a1'}, 'a1'),
          isFalse);
      expect(
          AdminWebCutover.allows({
            'mode': 'allowlist',
            'parentIds': ['a1']
          }, 'a1'),
          isFalse);
    });

    test('all moves everyone; mode is trimmed and case-insensitive', () {
      expect(AdminWebCutover.allows({'mode': 'all'}, 'anyone'), isTrue);
      expect(AdminWebCutover.allows({'mode': ' ALL '}, 'anyone'), isTrue);
      expect(
          AdminWebCutover.allows({
            'mode': ' AllowList ',
            'adminIds': ['a1']
          }, 'a1'),
          isTrue);
    });

    test('an empty uid never moves', () {
      expect(AdminWebCutover.allows({'mode': 'all'}, ''), isFalse);
    });
  });

  test('each screen has its own switch document', () {
    final ids = {
      AdminWebCutover.publicSiteCms,
      AdminWebCutover.curriculumBooks,
      AdminWebCutover.decisionHistory,
      AdminWebCutover.noShowAlerts,
      AdminWebCutover.sendNotification,
      AdminWebCutover.timesheetReview,
      AdminWebCutover.adminHome,
      AdminWebCutover.chat,
    };
    expect(ids.length, 8);
    expect(ids, contains('admin_public_site_cms_web_cutover'));
    expect(ids, contains('admin_curriculum_books_web_cutover'));
    expect(ids, contains('admin_decision_history_web_cutover'));
    expect(ids, contains('admin_no_show_alerts_web_cutover'));
    expect(ids, contains('admin_send_notification_web_cutover'));
    expect(ids, contains('admin_timesheet_review_web_cutover'));
    expect(ids, contains('admin_home_web_cutover'));
    expect(ids, contains('admin_chat_web_cutover'));
  });

  test('off the web no switch is read and the answer is no', () async {
    AdminWebCutover.reset();
    for (final id in [
      AdminWebCutover.publicSiteCms,
      AdminWebCutover.curriculumBooks,
      AdminWebCutover.decisionHistory,
      AdminWebCutover.noShowAlerts,
      AdminWebCutover.sendNotification,
      AdminWebCutover.timesheetReview,
      AdminWebCutover.adminHome,
      AdminWebCutover.chat,
    ]) {
      expect(await AdminWebCutover.shouldUseWebPage(id, 'a1'), isFalse);
    }
  });

  test('student and content screens each have their own switch', () async {
    AdminWebCutover.reset();
    final ids = {
      AdminWebCutover.studentProgress,
      AdminWebCutover.studentAttendance,
      AdminWebCutover.classRecordings,
      AdminWebCutover.surahPodcasts,
    };
    expect(ids, {
      'admin_student_progress_web_cutover',
      'admin_student_attendance_web_cutover',
      'admin_class_recordings_web_cutover',
      'admin_surah_podcasts_web_cutover',
    });
    for (final id in ids) {
      expect(await AdminWebCutover.shouldUseWebPage(id, 'a1'), isFalse);
    }
  });
}
