import 'package:timezone/timezone.dart' as tz;

import '../../../core/utils/timezone_utils.dart';
import '../enums/shift_enums.dart';
import '../models/teaching_shift.dart';

/// The overlap rule for a teacher's own classes, free of Firestore so it can be
/// tested. Returns the earliest class that overlaps [start]–[end], or null.
/// Classes that only touch at an edge do not overlap.
TeachingShift? findClashingShift({
  required Iterable<TeachingShift> shifts,
  required DateTime start,
  required DateTime end,
  String? excludeShiftId,
}) {
  TeachingShift? earliest;
  for (final shift in shifts) {
    if (shift.id == excludeShiftId) continue;
    if (shift.status == ShiftStatus.cancelled) continue;
    if (!start.isBefore(shift.shiftEnd) || !end.isAfter(shift.shiftStart)) {
      continue;
    }
    if (earliest == null || shift.shiftStart.isBefore(earliest.shiftStart)) {
      earliest = shift;
    }
  }
  return earliest;
}

/// The earliest class that a weekly [slot] such as "4:00 PM - 5:00 PM" would
/// land on over the coming 14 days, or null. [days] and [slot] are in
/// [timeZone], the family's own. Anything unreadable counts as no clash.
/// The website's job board applies the same rule.
TeachingShift? findWeeklySlotClash({
  required Iterable<TeachingShift> shifts,
  required Iterable<String> days,
  required String slot,
  required String timeZone,
  required DateTime now,
}) {
  const names = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
  final weekdays = <int>{
    for (final day in days.map((d) => d.trim().toLowerCase()))
      if (day.length >= 3) names.indexOf(day.substring(0, 3)) + 1,
  }..remove(0);
  final times = slot.split(' - ');
  if (weekdays.isEmpty || times.length != 2) return null;
  final startMinutes = _minutesOfDay(times[0]);
  final endMinutes = _minutesOfDay(times[1]);
  if (startMinutes == null || endMinutes == null) return null;
  var length = endMinutes - startMinutes;
  if (length <= 0) length += 24 * 60;

  TimezoneUtils.initializeTimezones();
  final tz.Location location;
  try {
    location = tz.getLocation(timeZone);
  } on tz.LocationNotFoundException {
    return null;
  }

  final today = tz.TZDateTime.from(now, location);
  for (var offset = 0; offset < 14; offset++) {
    final date = DateTime.utc(today.year, today.month, today.day + offset);
    if (!weekdays.contains(date.weekday)) continue;
    final start = tz.TZDateTime(location, date.year, date.month, date.day,
        startMinutes ~/ 60, startMinutes % 60);
    final end = start.add(Duration(minutes: length));
    if (!end.isAfter(now)) continue;
    final clash = findClashingShift(shifts: shifts, start: start, end: end);
    if (clash != null) return clash;
  }
  return null;
}

/// "4:30 PM" as minutes from midnight, or null.
int? _minutesOfDay(String time) {
  final match = RegExp(r'^(\d{1,2}):(\d{2})\s*([AP]M)$', caseSensitive: false)
      .firstMatch(time.trim());
  if (match == null) return null;
  final hour = int.parse(match.group(1)!);
  final minute = int.parse(match.group(2)!);
  if (hour < 1 || hour > 12 || minute > 59) return null;
  final afternoon = match.group(3)!.toUpperCase() == 'PM';
  return (hour % 12 + (afternoon ? 12 : 0)) * 60 + minute;
}
