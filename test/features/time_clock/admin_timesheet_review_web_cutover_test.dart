import 'package:alluwalacademyadmin/core/web_cutover/admin_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

/// Timesheet Review moves to Next.js behind its own switch; phones keep Flutter.
void main() {
  test('Timesheet Review has its own switch document', () {
    expect(AdminWebCutover.timesheetReview,
        'admin_timesheet_review_web_cutover');
  });

  test('the switch fails closed', () {
    expect(AdminWebCutover.allows(null, 'a1'), isFalse);
    expect(AdminWebCutover.allows({'mode': 'off'}, 'a1'), isFalse);
    expect(
        AdminWebCutover.allows({
          'mode': 'allowlist',
          'adminIds': ['a2']
        }, 'a1'),
        isFalse);
    expect(AdminWebCutover.allows({'mode': 'all'}, 'a1'), isTrue);
  });

  test('off the web the Flutter screen stays', () async {
    AdminWebCutover.reset();
    expect(
        await AdminWebCutover.shouldUseWebPage(
            AdminWebCutover.timesheetReview, 'a1'),
        isFalse);
  });
}
