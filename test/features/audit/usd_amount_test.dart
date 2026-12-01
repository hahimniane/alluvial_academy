import 'package:flutter_test/flutter_test.dart';
import 'package:alluwalacademyadmin/features/audit/utils/usd_amount.dart';

void main() {
  group('parseUsdAmount', () {
    test('blank means no amount', () {
      expect(parseUsdAmount(null), 0);
      expect(parseUsdAmount(''), 0);
      expect(parseUsdAmount('   '), 0);
    });

    test('plain numbers', () {
      expect(parseUsdAmount('1500'), 1500);
      expect(parseUsdAmount('1500.5'), 1500.5);
      expect(parseUsdAmount('0.75'), 0.75);
    });

    test('currency signs and words no longer read as 0', () {
      expect(parseUsdAmount(r'$1500'), 1500);
      expect(parseUsdAmount(r'1500$'), 1500);
      expect(parseUsdAmount('1500 USD'), 1500);
      expect(parseUsdAmount(r'US$ 1,500.00'), 1500);
      expect(parseUsdAmount('300 dollars'), 300);
    });

    test('thousands separators', () {
      expect(parseUsdAmount('1,500'), 1500);
      expect(parseUsdAmount('1 500'), 1500);
      expect(parseUsdAmount('1\u202F500'), 1500);
      expect(parseUsdAmount("1'500"), 1500);
      expect(parseUsdAmount('1,500,000'), 1500000);
      expect(parseUsdAmount('1.500.000'), 1500000);
    });

    test('comma or dot as the decimal mark', () {
      expect(parseUsdAmount('1500,50'), 1500.5);
      expect(parseUsdAmount('1500,5'), 1500.5);
      expect(parseUsdAmount('1,500.50'), 1500.5);
      expect(parseUsdAmount('1.500,50'), 1500.5);
      expect(parseUsdAmount('1 500,50 \$'), 1500.5);
    });

    test('rounds to cents', () {
      expect(parseUsdAmount('10.006'), closeTo(10.01, 1e-9));
      expect(parseUsdAmount('10.004'), closeTo(10.0, 1e-9));
    });

    test('text that is not one amount is refused, not saved as 0', () {
      expect(parseUsdAmount('abc'), isNull);
      expect(parseUsdAmount(r'$'), isNull);
      expect(parseUsdAmount('-50'), isNull);
      expect(parseUsdAmount('100-200'), isNull);
      expect(parseUsdAmount('1,50,0'), isNull);
      expect(parseUsdAmount('1.5.0'), isNull);
      expect(parseUsdAmount('1,500.50.2'), isNull);
    });
  });
}
