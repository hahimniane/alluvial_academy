/// The rules that keep teaching time and leadership time apart on the time
/// clock. Plain Dart with no Flutter or Firebase, so every rule is testable.
library;

/// The two kinds of work a person clocks into. Their hours never add up
/// together.
enum ClockSection { teaching, leadership }

/// The section a `shift_category` belongs to. A class with no category is a
/// teaching class; leadership, meetings, training and anything else that is
/// not teaching count as leadership.
ClockSection clockSectionOfCategory(String? raw) {
  final value = (raw ?? '').trim().toLowerCase();
  return value.isEmpty || value == 'teaching'
      ? ClockSection.teaching
      : ClockSection.leadership;
}

/// What the hours summary needs to know about one clock-in.
class ClockEntry {
  const ClockEntry({
    required this.clockIn,
    this.clockOut,
    this.totalHours,
    this.status,
    this.category,
    bool? running,
  }) : running = running ?? clockOut == null;

  final DateTime? clockIn;

  /// The paid end when it is known, otherwise the actual clock-out.
  final DateTime? clockOut;

  /// The stored total as the timesheet list shows it: `HH:MM` or `HH:MM:SS`.
  final String? totalHours;

  final String? status;
  final String? category;

  /// Still clocked in. Defaults to "no clock-out".
  final bool running;

  ClockSection get section => clockSectionOfCategory(category);

  bool get isRejected => (status ?? '').trim().toLowerCase() == 'rejected';
}

/// Clocked time of one section for the current week and the current month.
class ClockSectionHours {
  const ClockSectionHours({required this.week, required this.month});

  static const zero =
      ClockSectionHours(week: Duration.zero, month: Duration.zero);

  final Duration week;
  final Duration month;
}

/// Monday 00:00 of the week [now] is in, in the device's local time.
DateTime clockWeekStart(DateTime now) {
  final local = now.toLocal();
  return DateTime(local.year, local.month, local.day - (local.weekday - 1));
}

/// The Monday after [clockWeekStart]; the week ends just before it.
DateTime clockWeekEnd(DateTime now) {
  final start = clockWeekStart(now);
  return DateTime(start.year, start.month, start.day + 7);
}

/// The first day of the calendar month [now] is in, in local time.
DateTime clockMonthStart(DateTime now) {
  final local = now.toLocal();
  return DateTime(local.year, local.month);
}

/// The first day of the following month; the month ends just before it.
DateTime clockMonthEnd(DateTime now) {
  final start = clockMonthStart(now);
  return DateTime(start.year, start.month + 1);
}

final RegExp _storedTotal = RegExp(r'^(\d+):(\d{1,2})(?::(\d{1,2}))?$');

/// The stored total of a timesheet row, or null when it holds nothing usable
/// (missing, unreadable, or zero).
Duration? parseStoredClockTotal(String? text) {
  final match = _storedTotal.firstMatch((text ?? '').trim());
  if (match == null) return null;
  final total = Duration(
    hours: int.parse(match.group(1)!),
    minutes: int.parse(match.group(2)!),
    seconds: int.parse(match.group(3) ?? '0'),
  );
  return total > Duration.zero ? total : null;
}

/// How long one finished clock-in counts for: the total its timesheet row
/// shows, so a summary equals the sum of the rows a person can see. Only a row
/// with no usable total falls back to clock-in until clock-out.
Duration clockEntryDuration(ClockEntry entry) {
  final stored = parseStoredClockTotal(entry.totalHours);
  if (stored != null) return stored;
  final start = entry.clockIn;
  final end = entry.clockOut;
  if (start == null || end == null || !end.isAfter(start)) {
    return Duration.zero;
  }
  return end.difference(start);
}

/// The clocked time of [section] for the week and the month [now] is in.
///
/// Rejected clock-ins never count, a session that is still running does not
/// count, and a clock-in belongs to the period its clock-in time falls in.
ClockSectionHours sumClockSectionHours(
  Iterable<ClockEntry> entries,
  ClockSection section,
  DateTime now,
) {
  final weekStart = clockWeekStart(now);
  final weekEnd = clockWeekEnd(now);
  final monthStart = clockMonthStart(now);
  final monthEnd = clockMonthEnd(now);

  var week = Duration.zero;
  var month = Duration.zero;
  for (final entry in entries) {
    final clockIn = entry.clockIn;
    if (clockIn == null ||
        entry.running ||
        entry.isRejected ||
        entry.section != section) {
      continue;
    }
    final duration = clockEntryDuration(entry);
    if (!clockIn.isBefore(weekStart) && clockIn.isBefore(weekEnd)) {
      week += duration;
    }
    if (!clockIn.isBefore(monthStart) && clockIn.isBefore(monthEnd)) {
      month += duration;
    }
  }
  return ClockSectionHours(week: week, month: month);
}

/// Whether the person clocked into [section] during the calendar month [now]
/// is in, whatever became of that clock-in.
bool clockedInThisMonth(
  Iterable<ClockEntry> entries,
  ClockSection section,
  DateTime now,
) {
  final monthStart = clockMonthStart(now);
  final monthEnd = clockMonthEnd(now);
  return entries.any((entry) {
    final clockIn = entry.clockIn;
    return entry.section == section &&
        clockIn != null &&
        !clockIn.isBefore(monthStart) &&
        clockIn.isBefore(monthEnd);
  });
}

/// `3h 30m`, `45m`, `2h`, and `0h` for nothing. Whole minutes, rounded down.
String formatClockHours(Duration duration) {
  final minutes = duration.isNegative ? 0 : duration.inMinutes;
  final hours = minutes ~/ 60;
  final rest = minutes % 60;
  if (hours == 0 && rest == 0) return '0h';
  if (hours == 0) return '${rest}m';
  if (rest == 0) return '${hours}h';
  return '${hours}h ${rest}m';
}

/// A class or a duty as the time clock shows it.
class ClockShift {
  const ClockShift({
    required this.id,
    required this.name,
    required this.start,
    required this.end,
    required this.section,
    this.cancelled = false,
  });

  final String id;
  final String name;
  final DateTime start;
  final DateTime end;
  final ClockSection section;

  /// A cancelled class or duty is never clocked into.
  final bool cancelled;
}

/// Whether the session shown as open on [running] keeps a class or duty of
/// [section] from being clocked into. One session runs at a time.
///
/// Only a session of the other section does, and only while its own class or
/// duty is not over: one whose end time has passed can never hold the other
/// section up, however it was left. [stillOpen] says whether a clock-in is
/// really still open for it, for a caller that knows: a class left marked as
/// running with no open clock-in holds nothing up either. Leave it null when
/// that is not known.
bool clockSessionBlocks({
  required ClockShift running,
  required ClockSection section,
  required DateTime now,
  bool? stillOpen,
}) {
  if (running.section == section) return false;
  if (now.isAfter(running.end)) return false;
  return stillOpen ?? true;
}

/// Clock-in opens one minute before the start and closes at the end, both
/// included.
bool clockInWindowIsOpen({
  required DateTime start,
  required DateTime end,
  required DateTime now,
}) {
  final opensAt = start.subtract(const Duration(minutes: 1));
  return !now.isBefore(opensAt) && !now.isAfter(end);
}

/// The items whose clock-in window is open at [now], the one that started
/// last first (then by id, so the order never depends on how they were
/// loaded). The first is the one a clock-in goes to.
///
/// With back-to-back classes, the minute before the second one starts is also
/// the last minute of the first. A clock-in pressed then is for the class
/// that is starting. Given to the class that is ending, it is closed seconds
/// later with no time worked, and the class the teacher then teaches has no
/// clock-in at all.
///
/// [cancelled] leaves out what must never be clocked into.
List<T> openForClockIn<T>(
  Iterable<T> items, {
  required DateTime now,
  required DateTime Function(T item) start,
  required DateTime Function(T item) end,
  required String Function(T item) id,
  bool Function(T item)? cancelled,
}) {
  final open = items
      .where((item) =>
          !(cancelled?.call(item) ?? false) &&
          clockInWindowIsOpen(start: start(item), end: end(item), now: now))
      .toList();
  open.sort((a, b) {
    final byStart = start(b).compareTo(start(a));
    return byStart != 0 ? byStart : id(a).compareTo(id(b));
  });
  return open;
}

/// The class or duty of [section] to clock into at [now]: the one that
/// started last among those whose window is open, or null.
ClockShift? clockShiftToClockInto(
  Iterable<ClockShift> shifts,
  ClockSection section,
  DateTime now,
) {
  final open = openForClockIn<ClockShift>(
    shifts.where((shift) => shift.section == section),
    now: now,
    start: (shift) => shift.start,
    end: (shift) => shift.end,
    id: (shift) => shift.id,
    cancelled: (shift) => shift.cancelled,
  );
  return open.isEmpty ? null : open.first;
}

/// The sections a person has: one for each kind of class or duty and each
/// kind of clock-in they hold. Someone with nothing at all has Teaching.
Set<ClockSection> clockSectionsHeld({
  Iterable<ClockSection> shifts = const [],
  Iterable<ClockSection> entries = const [],
}) {
  final held = <ClockSection>{...shifts, ...entries};
  return held.isEmpty ? {ClockSection.teaching} : held;
}

/// The section the time clock opens on: the one with a running session, else
/// one with something to clock into, else Teaching (Leadership for a person
/// who has only that).
ClockSection openingClockSection({
  required Set<ClockSection> held,
  ClockSection? running,
  Set<ClockSection> clockable = const {},
}) {
  if (running != null) return running;
  for (final section in ClockSection.values) {
    if (clockable.contains(section)) return section;
  }
  return held.contains(ClockSection.teaching) || held.isEmpty
      ? ClockSection.teaching
      : ClockSection.leadership;
}
