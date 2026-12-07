import 'package:alluwalacademyadmin/features/forms/services/admin_forms_submissions_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  group('AdminFormsSubmissionsWebCutover.allows (fails closed)', () {
    test('no document keeps every admin on the Flutter screen', () {
      expect(AdminFormsSubmissionsWebCutover.allows(null, 'a1'), isFalse);
      expect(AdminFormsSubmissionsWebCutover.allows({}, 'a1'), isFalse);
    });

    test('off, unknown or missing mode keeps admins on Flutter', () {
      expect(
          AdminFormsSubmissionsWebCutover.allows({
            'mode': 'off',
            'adminIds': ['a1']
          }, 'a1'),
          isFalse);
      expect(AdminFormsSubmissionsWebCutover.allows({'mode': 'everyone'}, 'a1'),
          isFalse);
      expect(
          AdminFormsSubmissionsWebCutover.allows({
            'adminIds': ['a1']
          }, 'a1'),
          isFalse);
    });

    test('allowlist moves only the named admins', () {
      final data = {
        'mode': 'allowlist',
        'adminIds': ['a1', 'a2']
      };
      expect(AdminFormsSubmissionsWebCutover.allows(data, 'a1'), isTrue);
      expect(AdminFormsSubmissionsWebCutover.allows(data, 'a3'), isFalse);
      expect(
          AdminFormsSubmissionsWebCutover.allows({'mode': 'allowlist'}, 'a1'),
          isFalse);
      expect(
          AdminFormsSubmissionsWebCutover.allows(
              {'mode': 'allowlist', 'adminIds': 'a1'}, 'a1'),
          isFalse);
      // The parent switch's key does not count here.
      expect(
          AdminFormsSubmissionsWebCutover.allows({
            'mode': 'allowlist',
            'parentIds': ['a1']
          }, 'a1'),
          isFalse);
    });

    test('all moves everyone; mode is trimmed and case-insensitive', () {
      expect(AdminFormsSubmissionsWebCutover.allows({'mode': 'all'}, 'anyone'),
          isTrue);
      expect(
          AdminFormsSubmissionsWebCutover.allows({'mode': ' ALL '}, 'anyone'),
          isTrue);
      expect(
          AdminFormsSubmissionsWebCutover.allows({
            'mode': ' AllowList ',
            'adminIds': ['a1']
          }, 'a1'),
          isTrue);
    });

    test('an empty uid never moves', () {
      expect(
          AdminFormsSubmissionsWebCutover.allows({'mode': 'all'}, ''), isFalse);
    });
  });

  test('off the web the switch is never read and the answer is no', () async {
    AdminFormsSubmissionsWebCutover.reset();
    expect(
        await AdminFormsSubmissionsWebCutover.shouldUseWebPage('a1'), isFalse);
  });
}
