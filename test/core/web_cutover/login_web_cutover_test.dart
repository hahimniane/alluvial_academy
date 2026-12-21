import 'package:alluwalacademyadmin/core/web_cutover/login_web_cutover.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('only mode all moves the sign-in', () {
    expect(LoginWebCutover.allows({'mode': 'all'}), isTrue);
    expect(LoginWebCutover.allows({'mode': 'off'}), isFalse);
    expect(LoginWebCutover.allows({'mode': 'allowlist'}), isFalse);
    expect(LoginWebCutover.allows(null), isFalse);
  });

  test('a class link is carried to the web sign-in', () {
    expect(LoginWebCutover.webLoginPath(), '/login/');
    expect(LoginWebCutover.webLoginPath(joinShiftId: '  '), '/login/');
    expect(
      LoginWebCutover.webLoginPath(joinShiftId: 'abc_1'),
      '/login/?next=%2Fapp%2F%3FjoinShift%3Dabc_1',
    );
  });

  test('the web page can ask to keep the Flutter sign-in', () {
    expect(
      LoginWebCutover.stayRequested(
          Uri.parse('https://x.org/app/?flutterLogin=1#/phone-login')),
      isTrue,
    );
    expect(LoginWebCutover.stayRequested(Uri.parse('https://x.org/app/#/login')),
        isFalse);
  });
}
