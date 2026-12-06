import 'package:alluwalacademyadmin/features/audit/models/teacher_audit_full.dart';
import 'package:flutter_test/flutter_test.dart';

TeacherAuditFull _audit(String yearMonth, List<Map<String, dynamic>> forms) =>
    TeacherAuditFull(
      id: 't1_$yearMonth',
      oderId: 't1',
      teacherEmail: '',
      teacherName: 'Teacher',
      yearMonth: yearMonth,
      hoursTaughtBySubject: const {},
      totalHoursTaught: 0,
      totalClassesScheduled: 0,
      totalClassesCompleted: 0,
      totalClassesMissed: 0,
      totalClassesCancelled: 0,
      completionRate: 0,
      totalClockIns: 0,
      onTimeClockIns: 0,
      lateClockIns: 0,
      avgLatencyMinutes: 0,
      punctualityRate: 0,
      readinessFormsRequired: 0,
      readinessFormsSubmitted: 0,
      formComplianceRate: 0,
      staffMeetingsScheduled: 0,
      staffMeetingsMissed: 0,
      meetingLateArrivals: 0,
      quizzesGiven: 0,
      assignmentsGiven: 0,
      midtermCompleted: false,
      finalExamCompleted: false,
      semesterProjectStatus: '',
      overdueTasks: 0,
      weeklyRecordingsSent: 0,
      connecteamSignIns: 0,
      classRemindersSet: 0,
      internetDropOffs: 0,
      status: AuditStatus.pending,
      issues: const [],
      detailedForms: forms,
      automaticScore: 0,
      coachScore: 0,
      overallScore: 0,
      performanceTier: '',
      lastUpdated: DateTime(2026, 12, 1),
    );

void main() {
  final undecided = [
    {'acceptanceKind': 'missed_shift_linked'},
    {'acceptanceKind': 'no_timesheet_makeup', 'makeupApprovalStatus': ''},
  ];

  test('before the strict clock month, undecided makeups block the evaluation', () {
    expect(_audit('2026-10', undecided).pendingMakeupAdminDecisionsCount, 2);
  });

  test('from the strict clock month on, makeups never block the evaluation', () {
    expect(_audit('2026-11', undecided).pendingMakeupAdminDecisionsCount, 0);
    expect(_audit('2026-12', undecided).pendingMakeupAdminDecisionsCount, 0);
  });
}
