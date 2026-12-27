import 'package:alluwalacademyadmin/features/time_clock/enums/timesheet_enums.dart';
import 'package:alluwalacademyadmin/features/time_clock/models/timesheet_entry.dart';
import 'package:alluwalacademyadmin/features/time_clock/services/clock_section_entries.dart';
import 'package:alluwalacademyadmin/features/time_clock/services/clock_sections.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';

TimesheetEntry _row(
  String date, {
  String start = '9:00 AM',
  String end = '10:00 AM',
  Map<String, dynamic>? raw,
}) {
  return TimesheetEntry(
    date: date,
    subject: 'Sample Student',
    start: start,
    end: end,
    totalHours: '01:00',
    description: '',
    status: TimesheetStatus.approved,
    rawDocumentData: raw,
  );
}

void main() {
  group('clockEntryFromTimesheet', () {
    test('reads the clock-in, the paid end, the total and the kind', () {
      final entry = clockEntryFromTimesheet({
        'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 9)),
        'clock_out_timestamp':
            Timestamp.fromDate(DateTime(2026, 10, 13, 10, 20)),
        'effective_end_timestamp':
            Timestamp.fromDate(DateTime(2026, 10, 13, 10)),
        'end_time': '10:20 AM',
        'total_hours': '01:00',
        'status': 'approved',
        'shift_category': 'leadership',
      });

      expect(entry.clockIn, DateTime(2026, 10, 13, 9));
      expect(entry.clockOut, DateTime(2026, 10, 13, 10));
      expect(entry.totalHours, '01:00');
      expect(entry.status, 'approved');
      expect(entry.section, ClockSection.leadership);
      expect(entry.running, isFalse);
    });

    test('without a paid end, the clock-out is the end', () {
      final entry = clockEntryFromTimesheet({
        'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 9)),
        'clock_out_timestamp':
            Timestamp.fromDate(DateTime(2026, 10, 13, 9, 50)),
        'end_time': '9:50 AM',
      });

      expect(entry.clockOut, DateTime(2026, 10, 13, 9, 50));
      expect(entry.section, ClockSection.teaching);
      expect(clockEntryDuration(entry), const Duration(minutes: 50));
    });

    test('a row with no end is still running', () {
      final running = clockEntryFromTimesheet({
        'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 9)),
        'end_time': '',
        'total_hours': '00:00',
      });
      final neverSet = clockEntryFromTimesheet({
        'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 9)),
      });

      expect(running.running, isTrue);
      expect(neverSet.running, isTrue);
    });

    test('a row saved without timestamps is dated by what it lists', () {
      final entry = clockEntryFromTimesheet({
        'date': 'Oct 13, 2026',
        'start_time': '2:30 PM',
        'end_time': '3:30 PM',
        'total_hours': '01:00',
      });

      expect(entry.clockIn, DateTime(2026, 10, 13, 14, 30));
      expect(entry.running, isFalse);
      expect(clockEntryDuration(entry), const Duration(hours: 1));
    });

    test('a total that is not text is ignored', () {
      final entry = clockEntryFromTimesheet({
        'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 9)),
        'clock_out_timestamp':
            Timestamp.fromDate(DateTime(2026, 10, 13, 9, 30)),
        'end_time': '9:30 AM',
        'total_hours': 1.5,
      });

      expect(entry.totalHours, isNull);
      expect(clockEntryDuration(entry), const Duration(minutes: 30));
    });
  });

  group('shiftIdsWithOpenClockIn', () {
    final clockIn = Timestamp.fromDate(DateTime(2026, 10, 13, 9));

    test('names the classes whose clock-in is still open', () {
      final ids = shiftIdsWithOpenClockIn([
        // Open: no end yet.
        {'shift_id': 'duty-1', 'clock_in_timestamp': clockIn, 'end_time': ''},
        {'shift_id': 'class-2', 'clock_in_timestamp': clockIn},
        // Closed.
        {
          'shift_id': 'class-3',
          'clock_in_timestamp': clockIn,
          'end_time': '10:00 AM',
        },
        {
          'shift_id': 'class-4',
          'clock_in_timestamp': clockIn,
          'end_time': '',
          'clock_out_timestamp': Timestamp.fromDate(DateTime(2026, 10, 13, 10)),
        },
      ]);

      expect(ids, {'duty-1', 'class-2'});
    });

    test('a class left as running with every clock-in closed is not there', () {
      final ids = shiftIdsWithOpenClockIn([
        {
          'shift_id': 'duty-1',
          'clock_in_timestamp': clockIn,
          'end_time': '10:00 AM',
          'effective_end_timestamp':
              Timestamp.fromDate(DateTime(2026, 10, 13, 10)),
        },
      ]);

      expect(ids, isEmpty);
    });

    test('an open clock-in with no class is skipped', () {
      expect(
        shiftIdsWithOpenClockIn([
          {'clock_in_timestamp': clockIn, 'end_time': ''},
          {'shift_id': '  ', 'clock_in_timestamp': clockIn, 'end_time': ''},
        ]),
        isEmpty,
      );
      expect(shiftIdsWithOpenClockIn(const []), isEmpty);
    });
  });

  group('timesheet rows', () {
    test('a row knows its section from its document', () {
      expect(_row('Oct 13, 2026').clockSection, ClockSection.teaching);
      expect(
        _row('Oct 13, 2026', raw: {'shift_category': 'teaching'}).clockSection,
        ClockSection.teaching,
      );
      expect(
        _row('Oct 13, 2026', raw: {'shift_category': 'leadership'})
            .clockSection,
        ClockSection.leadership,
      );
      expect(
        _row('Oct 13, 2026', raw: {'shift_category': 'meeting'}).clockSection,
        ClockSection.leadership,
      );
    });

    test('a row typed by hand is read from its texts', () {
      final entry = clockEntryOfTimesheetRow(_row('Oct 13, 2026'));

      expect(entry.clockIn, DateTime(2026, 10, 13, 9));
      expect(entry.totalHours, '01:00');
      expect(entry.running, isFalse);
      expect(entry.section, ClockSection.teaching);
    });

    test('rows are ordered by real date, newest first', () {
      // As text, "Sep 30, 2026" sorts after "Oct 02, 2026" and
      // "Nov 01, 2025" after both.
      final rows = [
        _row('Sep 30, 2026'),
        _row('Nov 01, 2025'),
        _row('Oct 02, 2026', start: '8:00 AM'),
        _row('Oct 02, 2026', start: '3:00 PM'),
        _row('not a date'),
      ];

      sortTimesheetRowsNewestFirst(rows);

      expect(
        rows.map((row) => '${row.date} ${row.start}'),
        [
          'Oct 02, 2026 3:00 PM',
          'Oct 02, 2026 8:00 AM',
          'Sep 30, 2026 9:00 AM',
          'Nov 01, 2025 9:00 AM',
          'not a date 9:00 AM',
        ],
      );
    });

    test('the clock-in timestamp wins over the listed date', () {
      final rows = [
        _row('Oct 01, 2026', raw: {
          'date': 'Oct 01, 2026',
          'start_time': '9:00 AM',
          'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 1, 9)),
        }),
        _row('Oct 01, 2026', raw: {
          'date': 'Oct 01, 2026',
          'start_time': '9:00 AM',
          'clock_in_timestamp': Timestamp.fromDate(DateTime(2026, 10, 3, 9)),
        }),
      ];

      sortTimesheetRowsNewestFirst(rows);

      expect(
        clockEntryOfTimesheetRow(rows.first).clockIn,
        DateTime(2026, 10, 3, 9),
      );
    });
  });
}
