import 'package:alluwalacademyadmin/core/audit/audit_month.dart';
import 'package:alluwalacademyadmin/features/audit/services/teacher_audit_service.dart';
import 'package:alluwalacademyadmin/features/audit/models/teacher_audit_full.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  DateTime utc(String iso) => DateTime.parse(iso);

  test('a month runs from midnight to midnight in New York', () {
    expect(AuditMonth.start('2026-12').toUtc(), utc('2026-12-01T05:00:00Z'));
    expect(AuditMonth.end('2026-12').toUtc(), utc('2027-01-01T04:59:59Z'));
    expect(AuditMonth.closesAt('2026-12').toUtc(), utc('2027-01-01T05:00:00Z'));
  });

  test('follows the clock change inside the month', () {
    // November 2026 starts in summer time and ends in winter time.
    expect(AuditMonth.start('2026-11').toUtc(), utc('2026-11-01T04:00:00Z'));
    expect(AuditMonth.closesAt('2026-11').toUtc(), utc('2026-12-01T05:00:00Z'));
  });

  test('a class on the last evening of November belongs to November', () {
    // 7:59 pm in New York on Nov 30, already December in West Africa.
    final shift = utc('2026-12-01T00:59:00Z');
    expect(shift.isBefore(AuditMonth.end('2026-11')), isTrue);
    expect(shift.isBefore(AuditMonth.start('2026-12')), isTrue);
  });

  test('is over only once the next month has started in New York', () {
    expect(
        AuditMonth.isOver('2026-12', now: utc('2027-01-01T04:59:59Z')), isFalse);
    expect(
        AuditMonth.isOver('2026-12', now: utc('2027-01-01T05:00:00Z')), isTrue);
    expect(AuditMonth.isOver('2026-11', now: utc('2026-12-20T12:00:00Z')), isTrue);
    expect(AuditMonth.openingDay('2026-12'), DateTime(2027, 1, 1));
  });

  test('an unreadable month never blocks', () {
    expect(AuditMonth.isOver(''), isTrue);
  });

  test('an approval stops only for a change the admin can see', () {
    AuditNumbersChange change(double h1, double h2, double p1, double p2) =>
        AuditNumbersChange(oldHours: h1, newHours: h2, oldPay: p1, newPay: p2);
    expect(change(34.14, 35.11, 136.55, 140.45).isVisible, isTrue);
    expect(change(34.14, 34.14, 136.55, 132.55).isVisible, isTrue);
    expect(change(34.14, 34.14000001, 136.55, 136.5500001).isVisible, isFalse);
  });

  test('recalculating keeps the penalty an admin applied for missing forms', () {
    PaymentSummary pay(double gross, {double penalties = 0, double? form}) =>
        PaymentSummary(
          paymentsBySubject: const {},
          totalGrossPayment: gross,
          totalPenalties: penalties,
          totalBonuses: 0,
          totalNetPayment: gross - penalties,
          adminAdjustment: 0,
          adjustmentReason: '',
          adminId: '',
          formPenaltyTotal: form,
          formPenaltyReason: form == null ? null : 'late_class_report',
        );
    final merged = TeacherAuditService.mergePaymentForTest(
        pay(140), pay(136, penalties: 10, form: 10))!;
    expect(merged.totalPenalties, 10);
    expect(merged.formPenaltyTotal, 10);
    expect(merged.formPenaltyReason, 'late_class_report');
    expect(merged.totalNetPayment, 130);

    // Recalculating again must not take it twice.
    final again = TeacherAuditService.mergePaymentForTest(pay(140), merged)!;
    expect(again.totalNetPayment, 130);
  });
}
