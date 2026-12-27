/// Classes a teacher was booked for twice at the same time.
///
/// A teacher can be in one room at a time. When the schedule holds two classes
/// for the same teacher over the same hour — the same class entered twice, or
/// a second series created on top of an existing one — one of them ends the
/// day marked missed whatever the teacher did. Counting that as an absence
/// blames the teacher for a mistake in the schedule, and it did: one teacher's
/// month read "missed 17 classes" when three of those were second copies of
/// classes she had taught.
///
/// Kept free of Firestore so the rule can be tested on its own.
library;

/// The status the audit gives a class that lost its hour to another class.
/// It is the audit's own label: the class document is not changed.
const String kAuditStatusDoubleBooked = 'doubleBooked';

/// What a reader sees in place of the audit's own status label.
String auditClassStatusLabel(String status) =>
    status == kAuditStatusDoubleBooked ? 'Double-booked' : status;

/// One class, as much of it as the rule needs.
class ClassSlot {
  final String id;
  final DateTime start;
  final DateTime end;
  final String status;

  const ClassSlot({
    required this.id,
    required this.start,
    required this.end,
    required this.status,
  });

  bool get wasHeld =>
      status == 'fullyCompleted' ||
      status == 'completed' ||
      status == 'partiallyCompleted';

  bool get wasMissed => status == 'missed';
}

/// Two classes share an hour when they overlap for at least half of the
/// shorter one. A class that merely runs a few minutes into the next is not a
/// double booking.
bool _shareTheHour(ClassSlot a, ClassSlot b) {
  final latestStart = a.start.isAfter(b.start) ? a.start : b.start;
  final earliestEnd = a.end.isBefore(b.end) ? a.end : b.end;
  final overlap = earliestEnd.difference(latestStart).inSeconds;
  if (overlap <= 0) return false;
  final lengthA = a.end.difference(a.start).inSeconds;
  final lengthB = b.end.difference(b.start).inSeconds;
  final shorter = lengthA < lengthB ? lengthA : lengthB;
  return shorter > 0 && overlap * 2 >= shorter;
}

/// The missed classes of ONE teacher that must not count against them, each
/// mapped to the id of the class that held the same hour.
///
/// * A missed class that shares its hour with a class the teacher held is a
///   double booking: the teacher was teaching.
/// * Two missed classes that share an hour are one absence, not two: the
///   earlier (by start, then id) stays missed and the other is the double
///   booking.
Map<String, String> doubleBookedClasses(
    Iterable<ClassSlot> classesOfOneTeacher) {
  final valid = classesOfOneTeacher
      .where((c) => c.end.isAfter(c.start))
      .toList(growable: false);
  final held = valid.where((c) => c.wasHeld).toList(growable: false);
  final missed = valid.where((c) => c.wasMissed).toList()
    ..sort((a, b) {
      final byStart = a.start.compareTo(b.start);
      return byStart != 0 ? byStart : a.id.compareTo(b.id);
    });

  final result = <String, String>{};
  final counted = <ClassSlot>[];
  for (final m in missed) {
    ClassSlot? clash;
    for (final h in held) {
      if (_shareTheHour(m, h)) {
        clash = h;
        break;
      }
    }
    if (clash == null) {
      for (final earlier in counted) {
        if (_shareTheHour(m, earlier)) {
          clash = earlier;
          break;
        }
      }
    }
    if (clash == null) {
      counted.add(m);
    } else {
      result[m.id] = clash.id;
    }
  }
  return result;
}
