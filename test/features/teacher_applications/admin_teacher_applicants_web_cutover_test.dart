import 'package:alluwalacademyadmin/features/teacher_applications/services/admin_teacher_applicants_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AdminTeacherApplicantsWebCutover.allows (fails closed)', () {
    test('no document keeps every admin on the Flutter screen', () {
      expect(AdminTeacherApplicantsWebCutover.allows(null, 'a1'), isFalse);
      expect(AdminTeacherApplicantsWebCutover.allows({}, 'a1'), isFalse);
    });

    test('off, unknown or missing mode keeps admins on Flutter', () {
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'off', 'adminIds': ['a1']}, 'a1'), isFalse);
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'everyone'}, 'a1'), isFalse);
      expect(AdminTeacherApplicantsWebCutover.allows({'adminIds': ['a1']}, 'a1'), isFalse);
    });

    test('allowlist moves only the named admins', () {
      final data = {'mode': 'allowlist', 'adminIds': ['a1', 'a2']};
      expect(AdminTeacherApplicantsWebCutover.allows(data, 'a1'), isTrue);
      expect(AdminTeacherApplicantsWebCutover.allows(data, 'a3'), isFalse);
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'allowlist'}, 'a1'), isFalse);
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'allowlist', 'adminIds': 'a1'}, 'a1'), isFalse);
      // The parent switch's key does not count here.
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'allowlist', 'parentIds': ['a1']}, 'a1'), isFalse);
    });

    test('all moves everyone; mode is trimmed and case-insensitive', () {
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'all'}, 'anyone'), isTrue);
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': ' ALL '}, 'anyone'), isTrue);
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': ' AllowList ', 'adminIds': ['a1']}, 'a1'), isTrue);
    });

    test('an empty uid never moves', () {
      expect(AdminTeacherApplicantsWebCutover.allows({'mode': 'all'}, ''), isFalse);
    });
  });

  test('off the web the switch is never read and the answer is no', () async {
    AdminTeacherApplicantsWebCutover.reset();
    expect(await AdminTeacherApplicantsWebCutover.shouldUseWebPage('a1'), isFalse);
  });
}
