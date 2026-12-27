import 'package:cloud_firestore/cloud_firestore.dart';

import '../enums/shift_enums.dart';
import '../models/teaching_shift.dart';
import 'shift_trading.dart';

/// Pause requests (`class_pause_requests`). A teacher asks to pause upcoming
/// classes of their own; an admin approves or declines. Both go through
/// callables (requestClassPause, reviewClassPauseRequest): no client writes
/// the collection, and approving pauses exactly the classes the request names.
///
/// Only rules that need no Firestore live here, so they can be tested. The
/// reads and the callables are in `PauseRequestService`.
class PauseRequests {
  PauseRequests._();

  /// Same keys as the server's list, in the order they are offered.
  static const List<String> reasons = [
    'illness',
    'travel',
    'power_internet',
    'personal',
    'other',
  ];

  /// The most classes the server accepts in one request.
  static const int maxClasses = 20;

  /// The reason as one of [reasons]; anything unknown reads as `other`.
  static String reasonOf(String? value) {
    final key = (value ?? '').trim().toLowerCase();
    return reasons.contains(key) ? key : 'other';
  }

  static PauseRequest parse(String id, Map<String, dynamic> data) {
    final rawClasses = data['classes'];
    final classes = <PauseRequestClass>[
      if (rawClasses is List)
        for (final entry in rawClasses)
          PauseRequestClass(
            shiftId: _str(_record(entry)['shift_id']),
            title: _str(_record(entry)['title']),
            start: _dateOf(_record(entry)['start']),
            end: _dateOf(_record(entry)['end']),
            studentNames: _strings(_record(entry)['student_names']),
          ),
    ];
    final rawSkipped = data['skipped'];
    final reason = _str(data['reason_category']);
    return PauseRequest(
      id: id,
      teacherId: _str(data['teacher_id']),
      teacherName: _str(data['teacher_name']),
      shiftIds: _strings(data['shift_ids']),
      classes: classes,
      reasonCategory: reason.isEmpty ? 'other' : reason,
      notes: _str(data['notes']),
      status: _statusOf(data['status']),
      declineReason: _str(data['decline_reason']),
      reviewedByName: _str(data['reviewed_by_name']),
      pausedShiftIds: _strings(data['paused_shift_ids']),
      skippedShiftIds: [
        if (rawSkipped is List)
          for (final entry in rawSkipped)
            if (_str(_record(entry)['shift_id']).isNotEmpty)
              _str(_record(entry)['shift_id']),
      ],
      lifted: data['lifted_at'] != null,
      createdAt: _dateOf(data['created_at']),
    );
  }

  /// The request that speaks for each class: the newest one that names it.
  /// A withdrawn request says nothing, so an older answer shows through.
  static Map<String, PauseRequest> latestByShift(
    Iterable<PauseRequest> requests,
  ) {
    final newestFirst = requests.toList()
      ..sort((a, b) => _newestKey(b).compareTo(_newestKey(a)));
    final byShift = <String, PauseRequest>{};
    for (final request in newestFirst) {
      if (request.status == PauseRequestStatus.withdrawn) continue;
      for (final shiftId in request.shiftIds) {
        byShift.putIfAbsent(shiftId, () => request);
      }
    }
    return byShift;
  }

  /// The ids of classes with a request still waiting for an admin.
  static Set<String> pendingShiftIds(Iterable<PauseRequest> requests) {
    final ids = <String>{};
    for (final request in requests) {
      if (request.status == PauseRequestStatus.pending) {
        ids.addAll(request.shiftIds);
      }
    }
    return ids;
  }

  /// A teacher can ask to pause a class of theirs that is scheduled, has not
  /// started and is not already waiting for an admin.
  static bool canRequestPause({
    required ShiftStatus status,
    required DateTime? start,
    DateTime? now,
    bool waiting = false,
  }) {
    if (waiting || status != ShiftStatus.scheduled || start == null) {
      return false;
    }
    return start.isAfter(now ?? DateTime.now());
  }

  /// What [request] did to the class [shiftId], whose status is now
  /// [shiftStatus]. Null when no request speaks for it.
  static PauseState? stateFor(
    PauseRequest? request,
    String shiftId,
    ShiftStatus shiftStatus,
  ) {
    if (request == null) return null;
    switch (request.status) {
      case PauseRequestStatus.pending:
        return PauseState.waiting;
      case PauseRequestStatus.declined:
        return PauseState.declined;
      case PauseRequestStatus.withdrawn:
        return null;
      case PauseRequestStatus.approved:
        return request.pausedShiftIds.contains(shiftId) &&
                shiftStatus == ShiftStatus.cancelled
            ? PauseState.paused
            : PauseState.left;
    }
  }

  /// What the class's own page shows of [request]. A declined request is
  /// worth showing only while the class is still ahead.
  static PauseState? shownStateFor(
    PauseRequest? request,
    TeachingShift shift, {
    DateTime? now,
  }) {
    final answer = stateFor(request, shift.id, shift.status);
    if (answer != PauseState.declined) return answer;
    final upcoming = shift.status == ShiftStatus.scheduled &&
        shift.shiftStart.isAfter(now ?? DateTime.now());
    return upcoming ? answer : null;
  }

  /// The days a teacher can ask to pause from the class they opened: that
  /// class plus the upcoming scheduled classes of the same series, in date
  /// order. A day in [requested] is already waiting for an admin.
  static List<PauseDay> pauseDays({
    required TeachingShift opened,
    required Iterable<TeachingShift> candidates,
    required Set<String> requested,
    DateTime? now,
    int windowDays = ShiftTrading.seriesWindowDays,
  }) {
    final days = ShiftTrading.seriesOfferChoices(
      opened: opened,
      candidates: candidates,
      now: now,
      windowDays: windowDays,
    );
    return [
      for (final day in days)
        PauseDay(
          id: day.id,
          start: day.shiftStart,
          end: day.shiftEnd,
          state: requested.contains(day.id)
              ? PauseDayState.requested
              : PauseDayState.open,
        ),
    ];
  }

  /// Shortcuts for ticking days: the opened class alone, it and the classes
  /// right after it (three in all), and every class in its Sunday-to-Saturday
  /// week. Days already requested are never part of a pick, and a shortcut
  /// that would tick the same days as an earlier one is left out.
  static List<PauseQuickPick> quickPicks(List<PauseDay> days, String openedId) {
    final open = days.where((day) => day.state == PauseDayState.open).toList();
    PauseDay? opened;
    for (final day in open) {
      if (day.id == openedId) opened = day;
    }
    if (opened == null || open.length < 2) return const [];
    final from = opened.start;
    final next = open
        .where((day) => !day.start.isBefore(from))
        .take(3)
        .map((day) => day.id)
        .toList();
    final weekStart =
        DateTime(from.year, from.month, from.day - from.weekday % 7);
    final weekEnd =
        DateTime(weekStart.year, weekStart.month, weekStart.day + 7);
    final week = open
        .where((day) =>
            !day.start.isBefore(weekStart) && day.start.isBefore(weekEnd))
        .map((day) => day.id)
        .toList();
    final picks = [
      PauseQuickPick(kind: PauseQuickPickKind.only, ids: [opened.id]),
      PauseQuickPick(kind: PauseQuickPickKind.next, ids: next),
      PauseQuickPick(kind: PauseQuickPickKind.week, ids: week),
    ];
    final seen = <String>{};
    return picks.where((pick) {
      final key = (pick.ids.toList()..sort()).join('|');
      return seen.add(key);
    }).toList();
  }

  /// The ticked days that can still be requested, in date order, capped at
  /// the server's limit.
  static List<String> selection(List<PauseDay> days, Iterable<String> ticked) {
    final wanted = ticked.toSet();
    return days
        .where(
            (day) => day.state == PauseDayState.open && wanted.contains(day.id))
        .map((day) => day.id)
        .take(maxClasses)
        .toList();
  }

  /// Whether a set of ticked days is exactly what a shortcut would tick.
  static bool sameSelection(List<String> a, List<String> b) =>
      a.length == b.length && a.every(b.contains);

  /// An approved request an admin can still lift: not lifted, with a paused
  /// class still ahead.
  static bool canLiftPause(PauseRequest request, {DateTime? now}) {
    if (request.status != PauseRequestStatus.approved || request.lifted) {
      return false;
    }
    final at = now ?? DateTime.now();
    return request.classes.any((item) =>
        request.pausedShiftIds.contains(item.shiftId) &&
        item.start != null &&
        item.start!.isAfter(at));
  }

  /// The classes of [request] an approval actually paused.
  static List<PauseRequestClass> pausedClasses(PauseRequest request) =>
      request.classes
          .where((item) => request.pausedShiftIds.contains(item.shiftId))
          .toList();

  static int _newestKey(PauseRequest request) =>
      // A request still waiting on its server timestamp is the newest one.
      request.createdAt?.millisecondsSinceEpoch ?? 8640000000000000;

  static String _str(dynamic value) => value is String ? value.trim() : '';

  static List<String> _strings(dynamic value) => [
        if (value is List)
          for (final item in value)
            if (item is String && item.trim().isNotEmpty) item,
      ];

  static Map<dynamic, dynamic> _record(dynamic value) =>
      value is Map ? value : const {};

  static DateTime? _dateOf(dynamic value) {
    if (value is DateTime) return value;
    if (value is Timestamp) return value.toDate();
    if (value is Map && value['seconds'] is num) {
      return DateTime.fromMillisecondsSinceEpoch(
        ((value['seconds'] as num) * 1000).round(),
        isUtc: true,
      );
    }
    return null;
  }

  static PauseRequestStatus _statusOf(dynamic value) {
    switch (_str(value).toLowerCase()) {
      case 'approved':
        return PauseRequestStatus.approved;
      case 'declined':
        return PauseRequestStatus.declined;
      case 'withdrawn':
        return PauseRequestStatus.withdrawn;
      default:
        return PauseRequestStatus.pending;
    }
  }
}

enum PauseRequestStatus { pending, approved, declined, withdrawn }

/// What a request did to one class, as its teacher sees it. [left] is a class
/// an approved request named but did not pause (it had started or changed by
/// then), or one whose pause an admin has lifted.
enum PauseState { waiting, paused, declined, left }

enum PauseDayState { open, requested }

enum PauseQuickPickKind { only, next, week }

class PauseRequestClass {
  final String shiftId;

  /// Empty when the request carries no name for the class.
  final String title;
  final DateTime? start;
  final DateTime? end;
  final List<String> studentNames;

  const PauseRequestClass({
    required this.shiftId,
    required this.title,
    required this.start,
    required this.end,
    required this.studentNames,
  });
}

class PauseRequest {
  final String id;
  final String teacherId;
  final String teacherName;
  final List<String> shiftIds;
  final List<PauseRequestClass> classes;
  final String reasonCategory;
  final String notes;
  final PauseRequestStatus status;
  final String declineReason;
  final String reviewedByName;

  /// The classes the approval paused.
  final List<String> pausedShiftIds;

  /// Classes the approval left alone because they had started or changed.
  final List<String> skippedShiftIds;

  /// An admin put the paused classes back.
  final bool lifted;
  final DateTime? createdAt;

  const PauseRequest({
    required this.id,
    required this.teacherId,
    required this.teacherName,
    required this.shiftIds,
    required this.classes,
    required this.reasonCategory,
    required this.notes,
    required this.status,
    required this.declineReason,
    required this.reviewedByName,
    required this.pausedShiftIds,
    required this.skippedShiftIds,
    required this.lifted,
    required this.createdAt,
  });
}

/// One day of a series in the pause list.
class PauseDay {
  final String id;
  final DateTime start;
  final DateTime? end;
  final PauseDayState state;

  const PauseDay({
    required this.id,
    required this.start,
    required this.end,
    required this.state,
  });
}

class PauseQuickPick {
  final PauseQuickPickKind kind;
  final List<String> ids;

  const PauseQuickPick({required this.kind, required this.ids});
}
