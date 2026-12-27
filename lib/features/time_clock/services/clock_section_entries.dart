import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:intl/intl.dart';

import '../models/timesheet_entry.dart';
import 'clock_sections.dart';

DateTime? _moment(dynamic value) {
  if (value is Timestamp) return value.toDate();
  if (value is DateTime) return value;
  return null;
}

/// The date and start time a timesheet row lists, for rows saved without a
/// clock-in timestamp.
DateTime? _listedStart(dynamic date, dynamic time) {
  final day = (date ?? '').toString().trim();
  if (day.isEmpty) return null;
  final hour = (time ?? '').toString().trim();
  try {
    if (hour.isNotEmpty) {
      return DateFormat('MMM dd, yyyy h:mm a').parseLoose('$day $hour');
    }
  } catch (_) {}
  try {
    return DateFormat('MMM dd, yyyy').parseLoose(day);
  } catch (_) {
    return null;
  }
}

/// Reads a `timesheet_entries` document the way the hours summary and the
/// timesheet list need it. A row is running while its `end_time` is blank.
ClockEntry clockEntryFromTimesheet(Map<String, dynamic> data) {
  final clockOut = _moment(data['effective_end_timestamp']) ??
      _moment(data['clock_out_timestamp']) ??
      _moment(data['clock_out_time']);
  final total = data['total_hours'];
  return ClockEntry(
    clockIn: _moment(data['clock_in_timestamp']) ??
        _moment(data['clock_in_time']) ??
        _listedStart(data['date'], data['start_time']) ??
        _moment(data['created_at']),
    clockOut: clockOut,
    totalHours: total is String ? total : null,
    status: data['status']?.toString(),
    category: data['shift_category']?.toString(),
    running:
        (data['end_time'] ?? '').toString().trim().isEmpty && clockOut == null,
  );
}

/// The classes and duties that have a clock-in still open, by id, read from
/// the person's `timesheet_entries` documents.
Set<String> shiftIdsWithOpenClockIn(Iterable<Map<String, dynamic>> documents) {
  final ids = <String>{};
  for (final data in documents) {
    if (!clockEntryFromTimesheet(data).running) continue;
    final id = (data['shift_id'] ?? '').toString().trim();
    if (id.isNotEmpty) ids.add(id);
  }
  return ids;
}

/// The same reading for a row of the timesheet list. A row loaded from
/// Firestore carries its document; a row typed by hand only has its texts.
ClockEntry clockEntryOfTimesheetRow(TimesheetEntry row) {
  final data = row.rawDocumentData;
  if (data != null) return clockEntryFromTimesheet(data);
  final clockOut = _moment(row.clockOutTimestamp);
  return ClockEntry(
    clockIn: _moment(row.clockInTimestamp) ?? _listedStart(row.date, row.start),
    clockOut: clockOut,
    totalHours: row.totalHours,
    status: row.status.name,
    running: row.end.trim().isEmpty && clockOut == null,
  );
}

/// Newest clock-in first; rows with no readable date go last.
int compareClockInNewestFirst(DateTime? a, DateTime? b) {
  if (a == null && b == null) return 0;
  if (a == null) return 1;
  if (b == null) return -1;
  return b.compareTo(a);
}

/// Orders timesheet rows by the real date of their clock-in, newest first.
void sortTimesheetRowsNewestFirst(List<TimesheetEntry> rows) {
  final clockIns = Map<TimesheetEntry, DateTime?>.identity();
  for (final row in rows) {
    clockIns[row] = clockEntryOfTimesheetRow(row).clockIn;
  }
  rows.sort((a, b) => compareClockInNewestFirst(clockIns[a], clockIns[b]));
}
