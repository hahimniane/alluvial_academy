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
