import 'package:alluwalacademyadmin/features/tasks/services/admin_tasks_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AdminTasksWebCutover.allows (fails closed)', () {
    test('no document keeps every admin on the Flutter screen', () {
      expect(AdminTasksWebCutover.allows(null, 'a1'), isFalse);
      expect(AdminTasksWebCutover.allows({}, 'a1'), isFalse);
    });

    test('off, unknown or missing mode keeps admins on Flutter', () {
      expect(AdminTasksWebCutover.allows({'mode': 'off', 'adminIds': ['a1']}, 'a1'), isFalse);
      expect(AdminTasksWebCutover.allows({'mode': 'everyone'}, 'a1'), isFalse);
      expect(AdminTasksWebCutover.allows({'adminIds': ['a1']}, 'a1'), isFalse);
    });

    test('allowlist moves only the named admins', () {
      final data = {'mode': 'allowlist', 'adminIds': ['a1', 'a2']};
      expect(AdminTasksWebCutover.allows(data, 'a1'), isTrue);
      expect(AdminTasksWebCutover.allows(data, 'a3'), isFalse);
      expect(AdminTasksWebCutover.allows({'mode': 'allowlist'}, 'a1'), isFalse);
      expect(AdminTasksWebCutover.allows({'mode': 'allowlist', 'adminIds': 'a1'}, 'a1'), isFalse);
      // The parent switch's key does not count here.
      expect(AdminTasksWebCutover.allows({'mode': 'allowlist', 'parentIds': ['a1']}, 'a1'), isFalse);
    });

    test('all moves everyone; mode is trimmed and case-insensitive', () {
      expect(AdminTasksWebCutover.allows({'mode': 'all'}, 'anyone'), isTrue);
      expect(AdminTasksWebCutover.allows({'mode': ' ALL '}, 'anyone'), isTrue);
      expect(AdminTasksWebCutover.allows({'mode': ' AllowList ', 'adminIds': ['a1']}, 'a1'), isTrue);
    });

    test('an empty uid never moves', () {
      expect(AdminTasksWebCutover.allows({'mode': 'all'}, ''), isFalse);
    });
  });

  test('off the web the switch is never read and the answer is no', () async {
    AdminTasksWebCutover.reset();
    expect(await AdminTasksWebCutover.shouldUseWebPage('a1'), isFalse);
  });
}
