import 'package:alluwalacademyadmin/core/audit/double_booked_classes.dart';
import 'package:alluwalacademyadmin/features/audit/services/audit_class_log_row_builder.dart';
import 'package:alluwalacademyadmin/features/audit/services/teacher_audit_service.dart';
import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter_test/flutter_test.dart';

ClassSlot _slot(String id, String start, String end, String status) =>
    ClassSlot(
      id: id,
      start: DateTime.parse(start),
      end: DateTime.parse(end),
      status: status,
    );

void main() {
  group('doubleBookedClasses', () {
    test(
        'a missed class at the same time as a class that was held is a double booking',
        () {
      final result = doubleBookedClasses([
        _slot('held', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
            'partiallyCompleted'),
        _slot('copy', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z', 'missed'),
        _slot('other-day', '2026-11-12T20:00:00Z', '2026-11-12T21:00:00Z',
            'missed'),
      ]);
      expect(result, {'copy': 'held'});
    });

    test('two missed classes at the same time are one absence', () {
      final result = doubleBookedClasses([
        _slot('b', '2026-12-16T20:00:00Z', '2026-12-16T21:00:00Z', 'missed'),
        _slot('a', '2026-12-16T20:00:00Z', '2026-12-16T21:00:00Z', 'missed'),
      ]);
      expect(result, {'b': 'a'});
    });

    test('three copies of one hour still leave exactly one absence', () {
      final result = doubleBookedClasses([
        _slot('a', '2026-12-16T20:00:00Z', '2026-12-16T21:00:00Z', 'missed'),
        _slot('b', '2026-12-16T20:00:00Z', '2026-12-16T21:00:00Z', 'missed'),
        _slot('c', '2026-12-16T20:00:00Z', '2026-12-16T21:00:00Z', 'missed'),
      ]);
      expect(result.keys.toSet(), {'b', 'c'});
    });

    test('a longer class that contains a shorter one shares its hour', () {
      final result = doubleBookedClasses([
        _slot('two-hours', '2026-11-14T19:00:00Z', '2026-11-14T21:00:00Z',
            'missed'),
        _slot('one-hour', '2026-11-14T19:00:00Z', '2026-11-14T20:00:00Z',
            'fullyCompleted'),
      ]);
      expect(result, {'two-hours': 'one-hour'});
    });

    test(
        'back-to-back classes and a few minutes of overrun are not double bookings',
        () {
      final result = doubleBookedClasses([
        _slot('first', '2026-11-11T19:00:00Z', '2026-11-11T20:00:00Z',
            'fullyCompleted'),
        _slot('next', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z', 'missed'),
        _slot('overrun', '2026-11-11T20:50:00Z', '2026-11-11T21:50:00Z',
            'missed'),
      ]);
      expect(result, isEmpty);
    });

    test('a class still to come, or cancelled, excuses nothing', () {
      final result = doubleBookedClasses([
        _slot(
            'missed', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z', 'missed'),
        _slot('scheduled', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
            'scheduled'),
        _slot('cancelled', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
            'cancelled'),
      ]);
      expect(result, isEmpty);
    });
  });

  group('the audit', () {
    Map<String, dynamic> shift(
            String teacher, String start, String end, String status) =>
        {
          'teacher_id': teacher,
          'shift_start': Timestamp.fromDate(DateTime.parse(start)),
          'shift_end': Timestamp.fromDate(DateTime.parse(end)),
          'status': status,
        };
    final monthStart = DateTime.parse('2026-11-01T04:00:00Z');
    final monthEnd = DateTime.parse('2026-12-01T04:59:59Z');

    test('looks for double bookings per teacher and inside the month only', () {
      final result = TeacherAuditService.doubleBookedByTeacher(
        [
          MapEntry(
              't1-held',
              shift('t1', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
                  'completed')),
          MapEntry(
              't1-copy',
              shift('t1', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
                  'missed')),
          // Another teacher's class at the same hour says nothing about t2.
          MapEntry(
              't2-missed',
              shift('t2', '2026-11-11T20:00:00Z', '2026-11-11T21:00:00Z',
                  'missed')),
          // Outside the month: not part of this audit at all.
          MapEntry(
              't3-held',
              shift('t3', '2026-10-11T20:00:00Z', '2026-10-11T21:00:00Z',
                  'completed')),
          MapEntry(
              't3-copy',
              shift('t3', '2026-10-11T20:00:00Z', '2026-10-11T21:00:00Z',
                  'missed')),
        ],
        monthStart,
        monthEnd,
      );
      expect(result, {
        't1': {'t1-copy': 't1-held'},
      });
    });

    test(
        'keeps a double-booked class in the class log without calling it missed',
        () {
      const row = AuditClassLogRow(
        shiftId: 's',
        shiftStart: null,
        subject: 'Quran',
        statusRaw: kAuditStatusDoubleBooked,
        scheduledHours: 1,
        workedHours: 0,
        billedHours: 0,
        hasForm: false,
        formHours: 0,
        paymentSource: 'None',
        baseAmount: 0,
        manualAdjustment: 0,
        finalPayment: 0,
        hourlyRate: 4,
        theoreticalPay: 0,
      );
      expect(row.isDoubleBooked, isTrue);
      expect(row.statusRaw.toLowerCase().contains('missed'), isFalse);
      expect(auditClassStatusLabel(row.statusRaw), 'Double-booked');
      expect(auditClassStatusLabel('missed'), 'missed');
    });
  });
}
