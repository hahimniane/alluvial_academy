import 'package:timezone/timezone.dart' as tz;

import '../utils/timezone_utils.dart';

/// The month an audit covers, always measured in New York time.
///
/// The bounds used to follow the clock of the computer that ran the audit, so
/// a class on the last evening of the month landed in one month for an admin
/// in New York and in the next for an admin in West Africa. The weekly pay
/// check (functions/handlers/pay_integrity.js) already measured in New York.
class AuditMonth {
  AuditMonth._();

  static const String zone = 'America/New_York';

  static (int, int) _parse(String yearMonth) {
    final parts = yearMonth.trim().split('-');
    if (parts.length != 2) throw ArgumentError('Invalid yearMonth format');
    return (int.parse(parts[0]), int.parse(parts[1]));
  }

  static DateTime _midnight(int year, int month) {
    TimezoneUtils.initializeTimezones();
    final t = tz.TZDateTime(tz.getLocation(zone), year, month);
    return DateTime.fromMillisecondsSinceEpoch(t.millisecondsSinceEpoch);
  }

  /// First moment of the month.
  static DateTime start(String yearMonth) {
    final (year, month) = _parse(yearMonth);
    return _midnight(year, month);
  }

  /// First moment of the month after it: when the audit can be submitted.
  static DateTime closesAt(String yearMonth) {
    final (year, month) = _parse(yearMonth);
    return _midnight(year, month + 1);
  }

  /// Last second of the month.
  static DateTime end(String yearMonth) =>
      closesAt(yearMonth).subtract(const Duration(seconds: 1));

  /// Whether the month has ended, so no class of it can still be missing.
  /// An unreadable month never blocks.
  static bool isOver(String yearMonth, {DateTime? now}) {
    try {
      return !(now ?? DateTime.now()).isBefore(closesAt(yearMonth));
    } catch (_) {
      return true;
    }
  }

  /// The calendar day (New York) the audit opens for submission, for display.
  static DateTime openingDay(String yearMonth) {
    final (year, month) = _parse(yearMonth);
    return DateTime(year, month + 1, 1);
  }
}
