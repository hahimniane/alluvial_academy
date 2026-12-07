import 'package:alluwalacademyadmin/features/dashboard/utils/admin_home_web_messages.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  const frame = 'admin-home-frame-1';
  Map<String, Object?> message(Object? index,
          {String source = 'alluwal-admin-home',
          String f = frame,
          String type = 'navigate'}) =>
      {'source': source, 'frame': f, 'type': type, 'screenIndex': index};

  test('a navigate message from this frame opens a home destination', () {
    for (final index in [3, 6, 7, 11, 16, 17, 24, 28]) {
      expect(AdminHomeWebMessages.navigationIndex(message(index), frame), index);
    }
    expect(AdminHomeWebMessages.navigationIndex(message(7.0), frame), 7);
    expect(AdminHomeWebMessages.navigationIndex(message('24'), frame), 24);
  });

  test('anything else is ignored', () {
    expect(AdminHomeWebMessages.navigationIndex(null, frame), isNull);
    expect(AdminHomeWebMessages.navigationIndex('navigate', frame), isNull);
    expect(
        AdminHomeWebMessages.navigationIndex(
            message(7, source: 'alluwal-admin-forms'), frame),
        isNull);
    expect(
        AdminHomeWebMessages.navigationIndex(message(7, f: 'other'), frame),
        isNull);
    expect(
        AdminHomeWebMessages.navigationIndex(message(7, type: 'close'), frame),
        isNull);
    // Sections the home never opens (debug screens, settings) are refused.
    expect(AdminHomeWebMessages.navigationIndex(message(13), frame), isNull);
    expect(AdminHomeWebMessages.navigationIndex(message(18), frame), isNull);
    expect(AdminHomeWebMessages.navigationIndex(message(7.5), frame), isNull);
    expect(AdminHomeWebMessages.navigationIndex(message(null), frame), isNull);
  });
}
