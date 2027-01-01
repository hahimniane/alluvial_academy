import 'package:alluwalacademyadmin/features/audit/services/teacher_audit_service.dart';
import 'package:flutter_test/flutter_test.dart';

/// A generated class id is `tpl_<series>_<start in seconds>`, so two classes
/// of one teacher that start at the same moment end with the same characters.
void main() {
  const taught = 'tpl_seriesAAAAAAAAAAAAAA_1796169600';
  const duplicate = 'tpl_seriesBBBBBBBBBBBBBB_1796169600';

  bool links(String clockInShiftId, String classId) =>
      TeacherAuditService.timesheetShiftKeyLinksToTeachingShift(
          clockInShiftId, classId);

  group('a clock-in belongs to one class', () {
    test('the class it was made on', () {
      expect(links(taught, taught), isTrue);
      expect(links('  $taught ', taught), isTrue);
    });

    test('not the duplicate of that class that starts at the same moment', () {
      expect(taught.substring(taught.length - 8),
          duplicate.substring(duplicate.length - 8));
      expect(links(taught, duplicate), isFalse);
      expect(links(duplicate, taught), isFalse);
    });

    test('not a class whose id only ends the same way', () {
      expect(links('96169600', taught), isFalse);
      expect(links('xx_1796169600', taught), isFalse);
      expect(links('AbCdEfGhIjKlMnOpQrSt', 'ZZZZZZZZZZZZMnOpQrSt'), isFalse);
    });

    test('a clock-in with no class is for no class', () {
      expect(links('', taught), isFalse);
      expect(links('   ', taught), isFalse);
      expect(links('', ''), isFalse);
    });
  });
}
