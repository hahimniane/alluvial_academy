import 'package:alluwalacademyadmin/core/audit/teaching_audit_scope.dart';
import 'package:alluwalacademyadmin/features/audit/services/teacher_audit_service.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';

class _Doc implements QueryDocumentSnapshot<Object?> {
  _Doc(this.id, this._data);

  @override
  final String id;
  final Map<String, dynamic> _data;

  @override
  Object? data() => _data;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

class _Snapshot implements QuerySnapshot<Object?> {
  _Snapshot(this.docs);

  @override
  final List<QueryDocumentSnapshot<Object?>> docs;

  @override
  dynamic noSuchMethod(Invocation invocation) => super.noSuchMethod(invocation);
}

void main() {
  group('countsInTeachingAudit', () {
    test('a class counts, with or without a category', () {
      expect(countsInTeachingAudit({'shift_category': 'teaching'}), isTrue);
      expect(countsInTeachingAudit({'shift_category': ' Teaching '}), isTrue);
      expect(countsInTeachingAudit({'shift_category': ''}), isTrue);
      expect(countsInTeachingAudit({'shift_category': null}), isTrue);
      expect(countsInTeachingAudit({'teacher_id': 'a'}), isTrue);
      expect(countsInTeachingAudit(null), isTrue);
    });

    test('leadership duties, meetings and trainings do not', () {
      expect(countsInTeachingAudit({'shift_category': 'leadership'}), isFalse);
      expect(countsInTeachingAudit({'shift_category': 'meeting'}), isFalse);
      expect(countsInTeachingAudit({'shift_category': 'Training'}), isFalse);
      expect(countsInTeachingAudit({'shiftCategory': 'leadership'}), isFalse);
    });
  });

  group('what a teaching audit reads', () {
    test('a leader who also teaches keeps only the classes', () {
      final kept = TeacherAuditService.teachingRecordsOnly([
        _Doc('class-1', {'teacher_id': 'lead', 'shift_category': 'teaching'}),
        _Doc('duty-1', {'teacher_id': 'lead', 'shift_category': 'leadership'}),
        _Doc('meeting-1', {'teacher_id': 'lead', 'shift_category': 'meeting'}),
        _Doc('class-2', {'teacher_id': 'lead'}),
      ]);
      expect(kept.map((d) => d.id), ['class-1', 'class-2']);
    });

    test('a leadership clock-in is not grouped under the teacher', () {
      final empty = _Snapshot(const []);
      final month = MonthData(
        shifts: ShiftDocs([
          _Doc('class-1', {'teacher_id': 'lead', 'shift_category': 'teaching'}),
        ]),
        timesheets: _Snapshot([
          _Doc('t-class', {'teacher_id': 'lead', 'shift_category': 'teaching'}),
          _Doc(
              't-duty', {'teacher_id': 'lead', 'shift_category': 'leadership'}),
          _Doc('t-old', {'teacher_id': 'lead'}),
          _Doc('t-only-leader', {
            'teacher_id': 'leader-only',
            'shift_category': 'leadership',
          }),
        ]),
        forms: empty,
        tasks: empty,
        users: empty,
        startDate: DateTime(2027, 6, 1),
        endDate: DateTime(2027, 6, 30),
      );
      final grouped = month.groupByTeacher();
      expect(grouped.timesheetsByTeacher['lead']!.map((d) => d.id),
          ['t-class', 't-old']);
      expect(grouped.timesheetsByTeacher.containsKey('leader-only'), isFalse);
    });
  });

  group('isPausedClass', () {
    test('a class cancelled by a pause is paused', () {
      expect(
          isPausedClass(
              {'status': 'cancelled', 'pre_pause_status': 'scheduled'}),
          isTrue);
      expect(
          isPausedClass({'status': 'cancelled', 'pause_request_id': 'req_1'}),
          isTrue);
    });

    test('an ordinary cancellation is not a pause', () {
      expect(isPausedClass({'status': 'cancelled'}), isFalse);
      expect(isPausedClass({'status': 'cancelled', 'pre_pause_status': '  '}),
          isFalse);
      expect(isPausedClass({'status': 'cancelled', 'pre_pause_status': null}),
          isFalse);
    });

    test('a class put back on the schedule is no longer paused', () {
      expect(isPausedClass({'status': 'scheduled'}), isFalse);
      expect(
          isPausedClass(
              {'status': 'scheduled', 'pause_request_id': 'left_over'}),
          isFalse);
      expect(isPausedClass({'status': 'missed'}), isFalse);
      expect(isPausedClass(null), isFalse);
    });
  });
}
