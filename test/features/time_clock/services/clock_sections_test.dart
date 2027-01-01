import 'package:alluwalacademyadmin/features/time_clock/services/clock_sections.dart';
import 'package:flutter_test/flutter_test.dart';

// Wednesday 14 October 2026, 10:00. The week runs Monday 12 to Sunday 18.
final _now = DateTime(2026, 10, 14, 10);

ClockEntry _entry(
  DateTime clockIn, {
  int minutes = 60,
  String? total,
  String? status = 'approved',
  String? category,
  bool? running,
}) {
  return ClockEntry(
    clockIn: clockIn,
    clockOut: clockIn.add(Duration(minutes: minutes)),
    totalHours: total,
    status: status,
    category: category,
    running: running,
  );
}

ClockShift _shift(
  String id,
  ClockSection section,
  DateTime start, {
  int minutes = 60,
}) {
  return ClockShift(
    id: id,
    name: id,
    start: start,
    end: start.add(Duration(minutes: minutes)),
    section: section,
  );
}

void main() {
  group('clockSectionOfCategory', () {
    test('a class with no category is teaching', () {
      expect(clockSectionOfCategory(null), ClockSection.teaching);
      expect(clockSectionOfCategory(''), ClockSection.teaching);
      expect(clockSectionOfCategory('   '), ClockSection.teaching);
    });

    test('teaching is read whatever the case or spacing', () {
      expect(clockSectionOfCategory('teaching'), ClockSection.teaching);
      expect(clockSectionOfCategory(' Teaching '), ClockSection.teaching);
      expect(clockSectionOfCategory('TEACHING'), ClockSection.teaching);
    });

    test('everything that is not teaching is leadership', () {
      expect(clockSectionOfCategory('leadership'), ClockSection.leadership);
      expect(clockSectionOfCategory('meeting'), ClockSection.leadership);
      expect(clockSectionOfCategory(' Training'), ClockSection.leadership);
      expect(clockSectionOfCategory('something else'), ClockSection.leadership);
    });
  });

  group('week and month', () {
    test('the week starts on Monday at midnight', () {
      expect(clockWeekStart(_now), DateTime(2026, 10, 12));
      expect(clockWeekEnd(_now), DateTime(2026, 10, 19));
      expect(clockWeekStart(DateTime(2026, 10, 12)), DateTime(2026, 10, 12));
      expect(
        clockWeekStart(DateTime(2026, 10, 18, 23, 59)),
        DateTime(2026, 10, 12),
      );
    });

    test('a week can start in the month before', () {
      expect(clockWeekStart(DateTime(2026, 10, 1, 9)), DateTime(2026, 9, 28));
      expect(clockWeekEnd(DateTime(2026, 10, 1, 9)), DateTime(2026, 10, 5));
    });

    test('the month is the calendar month', () {
      expect(clockMonthStart(_now), DateTime(2026, 10));
      expect(clockMonthEnd(_now), DateTime(2026, 11));
      expect(clockMonthEnd(DateTime(2026, 12, 31, 23)), DateTime(2027));
    });

    test('the week ends on the next Monday at midnight, every day of the year',
        () {
      // Seven calendar days, not 168 hours: in a week where the clocks change
      // the two differ by an hour, and the week still ends at midnight.
      for (var day = 0; day < 366; day++) {
        final at = DateTime(2026, 1, 1 + day, 15, 30);
        final start = clockWeekStart(at);
        final end = clockWeekEnd(at);

        expect(end, DateTime(start.year, start.month, start.day + 7));
        expect(end.weekday, DateTime.monday);
        expect([end.hour, end.minute, end.second], [0, 0, 0]);
        expect(at.isBefore(end) && !at.isBefore(start), isTrue);
        // An ordinary week is exactly 168 hours long.
        expect(end.difference(start).inHours, anyOf(167, 168, 169));
      }
    });
  });

  group('clockSessionBlocks', () {
    // A leadership duty from 9:30 to 10:30; it is 10:00.
    final duty =
        _shift('duty', ClockSection.leadership, DateTime(2026, 10, 14, 9, 30));

    test('a session of the other section holds a clock-in up', () {
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: _now,
        ),
        isTrue,
      );
      expect(
        clockSessionBlocks(
          running: _shift(
              'class', ClockSection.teaching, DateTime(2026, 10, 14, 9, 30)),
          section: ClockSection.leadership,
          now: _now,
        ),
        isTrue,
      );
    });

    test('a session of the same section does not', () {
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.leadership,
          now: _now,
        ),
        isFalse,
      );
    });

    test('a duty that is over never holds a class up', () {
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: DateTime(2026, 10, 14, 10, 30, 1),
        ),
        isFalse,
      );
      // Left marked as running for days.
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: DateTime(2026, 10, 17, 8),
          stillOpen: true,
        ),
        isFalse,
      );
    });

    test('it still holds at the very end of its time', () {
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: DateTime(2026, 10, 14, 10, 30),
        ),
        isTrue,
      );
    });

    test('a duty marked as running with no open clock-in holds nothing up', () {
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: _now,
          stillOpen: false,
        ),
        isFalse,
      );
      expect(
        clockSessionBlocks(
          running: duty,
          section: ClockSection.teaching,
          now: _now,
          stillOpen: true,
        ),
        isTrue,
      );
    });
  });

  group('sumClockSectionHours', () {
    test('nothing clocked is zero', () {
      final hours = sumClockSectionHours(const [], ClockSection.teaching, _now);
      expect(hours.week, Duration.zero);
      expect(hours.month, Duration.zero);
    });

    test('teaching and leadership never add up together', () {
      final entries = [
        _entry(DateTime(2026, 10, 13, 9), minutes: 60),
        _entry(DateTime(2026, 10, 13, 11), minutes: 30, category: 'teaching'),
        _entry(DateTime(2026, 10, 13, 14), minutes: 45, category: 'leadership'),
        _entry(DateTime(2026, 10, 13, 16), minutes: 15, category: 'meeting'),
      ];

      final teaching =
          sumClockSectionHours(entries, ClockSection.teaching, _now);
      final leadership =
          sumClockSectionHours(entries, ClockSection.leadership, _now);

      expect(teaching.week, const Duration(minutes: 90));
      expect(teaching.month, const Duration(minutes: 90));
      expect(leadership.week, const Duration(minutes: 60));
      expect(leadership.month, const Duration(minutes: 60));
    });

    test('an unknown category counts as leadership', () {
      final entries = [
        _entry(DateTime(2026, 10, 13, 9), minutes: 20, category: 'coaching'),
      ];

      expect(
        sumClockSectionHours(entries, ClockSection.leadership, _now).week,
        const Duration(minutes: 20),
      );
      expect(
        sumClockSectionHours(entries, ClockSection.teaching, _now).week,
        Duration.zero,
      );
    });

    test('a clock-in belongs to the week its clock-in falls in', () {
      final entries = [
        // Sunday night, one second before the week starts.
        _entry(DateTime(2026, 10, 11, 23, 59, 59), minutes: 60),
        // Monday 00:00 exactly: the first moment of the week.
        _entry(DateTime(2026, 10, 12), minutes: 10),
        // Sunday 23:30, runs past midnight into next week: still this week.
        _entry(DateTime(2026, 10, 18, 23, 30), minutes: 60),
        // Next Monday 00:00 exactly: next week.
        _entry(DateTime(2026, 10, 19), minutes: 5),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(hours.week, const Duration(minutes: 70));
      expect(hours.month, const Duration(minutes: 135));
    });

    test('a clock-in belongs to the month its clock-in falls in', () {
      final now = DateTime(2026, 10, 1, 10); // Thursday; week began 28 Sept.
      final entries = [
        // Wednesday 30 September: this week, last month.
        _entry(DateTime(2026, 9, 30, 9), minutes: 60),
        // 30 September 23:40, ends in October: still September.
        _entry(DateTime(2026, 9, 30, 23, 40), minutes: 60),
        // 1 October 00:00 exactly: the first moment of the month.
        _entry(DateTime(2026, 10), minutes: 20),
        // 1 November 00:00 exactly: next month.
        _entry(DateTime(2026, 11), minutes: 5),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, now);

      expect(hours.week, const Duration(minutes: 140));
      expect(hours.month, const Duration(minutes: 20));
    });

    test('a rejected clock-in never counts', () {
      final entries = [
        _entry(DateTime(2026, 10, 13, 9), minutes: 60, status: 'rejected'),
        _entry(DateTime(2026, 10, 13, 11), minutes: 60, status: ' Rejected '),
        _entry(DateTime(2026, 10, 13, 13), minutes: 30, status: 'pending'),
        _entry(DateTime(2026, 10, 13, 15), minutes: 15, status: 'draft'),
        _entry(DateTime(2026, 10, 13, 17), minutes: 5, status: null),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(hours.week, const Duration(minutes: 50));
    });

    test('a running session does not count', () {
      final entries = [
        ClockEntry(clockIn: DateTime(2026, 10, 14, 9)),
        _entry(DateTime(2026, 10, 14, 8), total: '01:00', running: true),
        _entry(DateTime(2026, 10, 13, 9), minutes: 25),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(entries.first.running, isTrue);
      expect(hours.week, const Duration(minutes: 25));
    });

    test('a clock-in with no date is left out', () {
      const entries = [ClockEntry(clockIn: null, totalHours: '02:00')];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(hours.month, Duration.zero);
    });

    test('each clock-in counts for the total its timesheet row shows', () {
      final entries = [
        // Clocked 90 minutes, capped to the 60 scheduled: counts 60.
        _entry(DateTime(2026, 10, 13, 9), minutes: 90, total: '01:00'),
        _entry(DateTime(2026, 10, 13, 12), minutes: 50, total: '00:45:30'),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(hours.week, const Duration(minutes: 105, seconds: 30));
    });

    test('a row with no usable total falls back to clock-in until clock-out',
        () {
      final entries = [
        _entry(DateTime(2026, 10, 13, 9), minutes: 40, total: null),
        _entry(DateTime(2026, 10, 13, 10), minutes: 30, total: ''),
        _entry(DateTime(2026, 10, 13, 11), minutes: 20, total: '00:00'),
        _entry(DateTime(2026, 10, 13, 12), minutes: 10, total: 'n/a'),
      ];

      final hours = sumClockSectionHours(entries, ClockSection.teaching, _now);

      expect(hours.week, const Duration(minutes: 100));
    });
  });

  group('parseStoredClockTotal', () {
    test('reads hours and minutes, with or without seconds', () {
      expect(parseStoredClockTotal('01:30'), const Duration(minutes: 90));
      expect(parseStoredClockTotal(' 2:05 '), const Duration(minutes: 125));
      expect(
        parseStoredClockTotal('00:45:30'),
        const Duration(minutes: 45, seconds: 30),
      );
      expect(parseStoredClockTotal('12:00:00'), const Duration(hours: 12));
    });

    test('nothing usable is null', () {
      expect(parseStoredClockTotal(null), isNull);
      expect(parseStoredClockTotal(''), isNull);
      expect(parseStoredClockTotal('00:00'), isNull);
      expect(parseStoredClockTotal('00:00:00'), isNull);
      expect(parseStoredClockTotal('1.5'), isNull);
      expect(parseStoredClockTotal('one hour'), isNull);
    });
  });

  group('clockEntryDuration', () {
    test('a clock-out before the clock-in counts for nothing', () {
      final entry = ClockEntry(
        clockIn: DateTime(2026, 10, 13, 9),
        clockOut: DateTime(2026, 10, 13, 8),
      );

      expect(clockEntryDuration(entry), Duration.zero);
    });
  });

  group('clockedInThisMonth', () {
    test('a clock-in of the section this month counts', () {
      final entries = [
        _entry(DateTime(2026, 10, 2, 9), category: 'leadership'),
      ];

      expect(
        clockedInThisMonth(entries, ClockSection.leadership, _now),
        isTrue,
      );
      expect(
        clockedInThisMonth(entries, ClockSection.teaching, _now),
        isFalse,
      );
    });

    test('a running or rejected clock-in still counts as a clock-in', () {
      expect(
        clockedInThisMonth(
          [
            _entry(DateTime(2026, 10, 14, 9),
                category: 'meeting', running: true),
          ],
          ClockSection.leadership,
          _now,
        ),
        isTrue,
      );
      expect(
        clockedInThisMonth(
          [
            _entry(DateTime(2026, 10, 3, 9),
                category: 'meeting', status: 'rejected'),
          ],
          ClockSection.leadership,
          _now,
        ),
        isTrue,
      );
    });

    test('another month, or no clock-in time, does not count', () {
      final entries = [
        _entry(DateTime(2026, 9, 30, 23, 59), category: 'leadership'),
        _entry(DateTime(2026, 11, 1), category: 'leadership'),
        const ClockEntry(clockIn: null, category: 'leadership'),
      ];

      expect(
        clockedInThisMonth(entries, ClockSection.leadership, _now),
        isFalse,
      );
      expect(
          clockedInThisMonth(const [], ClockSection.leadership, _now), isFalse);
    });

    test('the first and the last moment of the month are inside it', () {
      expect(
        clockedInThisMonth(
          [_entry(DateTime(2026, 10, 1), category: 'leadership')],
          ClockSection.leadership,
          _now,
        ),
        isTrue,
      );
      expect(
        clockedInThisMonth(
          [_entry(DateTime(2026, 10, 31, 23, 59), category: 'leadership')],
          ClockSection.leadership,
          _now,
        ),
        isTrue,
      );
    });
  });

  group('formatClockHours', () {
    test('hours and minutes', () {
      expect(
        formatClockHours(const Duration(hours: 3, minutes: 30)),
        '3h 30m',
      );
      expect(formatClockHours(const Duration(minutes: 45)), '45m');
      expect(formatClockHours(const Duration(hours: 2)), '2h');
      expect(formatClockHours(Duration.zero), '0h');
    });

    test('whole minutes, rounded down', () {
      expect(formatClockHours(const Duration(seconds: 59)), '0h');
      expect(formatClockHours(const Duration(minutes: 59, seconds: 59)), '59m');
      expect(formatClockHours(const Duration(hours: 40, minutes: 5)), '40h 5m');
      expect(formatClockHours(const Duration(minutes: -5)), '0h');
    });
  });

  group('clock-in window', () {
    final start = DateTime(2026, 10, 14, 10);
    final end = DateTime(2026, 10, 14, 11);

    bool open(DateTime now) =>
        clockInWindowIsOpen(start: start, end: end, now: now);

    test('opens one minute before the start', () {
      expect(open(DateTime(2026, 10, 14, 9, 58, 59)), isFalse);
      expect(open(DateTime(2026, 10, 14, 9, 59)), isTrue);
      expect(open(start), isTrue);
    });

    test('closes after the end', () {
      expect(open(end), isTrue);
      expect(open(end.add(const Duration(seconds: 1))), isFalse);
    });
  });

  group('clockShiftToClockInto', () {
    test('offers the one that started last among the open ones of the section',
        () {
      final shifts = [
        _shift('later', ClockSection.teaching, DateTime(2026, 10, 14, 9, 45)),
        _shift('earlier', ClockSection.teaching, DateTime(2026, 10, 14, 9, 15)),
        _shift('duty', ClockSection.leadership, DateTime(2026, 10, 14, 9)),
        _shift('tomorrow', ClockSection.teaching, DateTime(2026, 10, 15, 9)),
      ];

      expect(
        clockShiftToClockInto(shifts, ClockSection.teaching, _now)?.id,
        'later',
      );
      expect(
        clockShiftToClockInto(shifts, ClockSection.leadership, _now)?.id,
        'duty',
      );
    });

    test('the same start is settled by id, whatever the loading order', () {
      final first =
          _shift('a', ClockSection.teaching, DateTime(2026, 10, 14, 9, 30));
      final second =
          _shift('b', ClockSection.teaching, DateTime(2026, 10, 14, 9, 30));

      expect(
        clockShiftToClockInto([second, first], ClockSection.teaching, _now)?.id,
        'a',
      );
      expect(
        clockShiftToClockInto([first, second], ClockSection.teaching, _now)?.id,
        'a',
      );
    });

    test('back-to-back classes: the last minute belongs to the next class', () {
      final ending =
          _shift('ending', ClockSection.teaching, DateTime(2026, 10, 14, 9));
      final starting =
          _shift('starting', ClockSection.teaching, DateTime(2026, 10, 14, 10));
      final pressed = DateTime(2026, 10, 14, 9, 59, 20);

      expect(
        clockShiftToClockInto(
                [ending, starting], ClockSection.teaching, pressed)
            ?.id,
        'starting',
      );
      expect(
        clockShiftToClockInto([ending, starting], ClockSection.teaching,
                DateTime(2026, 10, 14, 9, 58, 59))
            ?.id,
        'ending',
      );
    });

    test('a cancelled class is passed over', () {
      final start = DateTime(2026, 10, 14, 9, 30);
      final cancelled = ClockShift(
        id: 'cancelled',
        name: 'cancelled',
        start: start,
        end: start.add(const Duration(minutes: 60)),
        section: ClockSection.teaching,
        cancelled: true,
      );
      final kept =
          _shift('kept', ClockSection.teaching, DateTime(2026, 10, 14, 9, 15));

      expect(
        clockShiftToClockInto([cancelled, kept], ClockSection.teaching, _now)
            ?.id,
        'kept',
      );
      expect(
        clockShiftToClockInto([cancelled], ClockSection.teaching, _now),
        isNull,
      );
    });

    test('nothing open is null', () {
      final shifts = [
        _shift('over', ClockSection.teaching, DateTime(2026, 10, 14, 7)),
        _shift('later', ClockSection.teaching, DateTime(2026, 10, 14, 12)),
      ];

      expect(
        clockShiftToClockInto(shifts, ClockSection.teaching, _now),
        isNull,
      );
      expect(
          clockShiftToClockInto(const [], ClockSection.teaching, _now), isNull);
    });
  });

  group('clockSectionsHeld', () {
    test('someone with nothing has Teaching', () {
      expect(clockSectionsHeld(), {ClockSection.teaching});
    });

    test('a class or a clock-in of a kind gives that section', () {
      expect(
        clockSectionsHeld(shifts: const [ClockSection.leadership]),
        {ClockSection.leadership},
      );
      expect(
        clockSectionsHeld(entries: const [ClockSection.leadership]),
        {ClockSection.leadership},
      );
      expect(
        clockSectionsHeld(
          shifts: const [ClockSection.teaching, ClockSection.teaching],
          entries: const [ClockSection.leadership],
        ),
        {ClockSection.teaching, ClockSection.leadership},
      );
    });
  });

  group('openingClockSection', () {
    const both = {ClockSection.teaching, ClockSection.leadership};

    test('the running session comes first', () {
      expect(
        openingClockSection(
          held: both,
          running: ClockSection.leadership,
          clockable: const {ClockSection.teaching},
        ),
        ClockSection.leadership,
      );
    });

    test('then a section with something to clock into', () {
      expect(
        openingClockSection(
          held: both,
          clockable: const {ClockSection.leadership},
        ),
        ClockSection.leadership,
      );
      expect(
        openingClockSection(held: both, clockable: both),
        ClockSection.teaching,
      );
    });

    test('otherwise Teaching, or Leadership for a person with only that', () {
      expect(openingClockSection(held: both), ClockSection.teaching);
      expect(
        openingClockSection(held: const {ClockSection.teaching}),
        ClockSection.teaching,
      );
      expect(
        openingClockSection(held: const {ClockSection.leadership}),
        ClockSection.leadership,
      );
      expect(openingClockSection(held: const {}), ClockSection.teaching);
    });
  });
}
