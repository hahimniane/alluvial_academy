/**
 * Audits page list, exports, leader pay and messages. Mirrors
 * test/features/audit/{usd_amount,strict_policy_makeup_gate,
 * audit_message_composer,audit_status_name,teacher_audit_full_teacher_uid}_test.dart
 * and the Flutter screen's list logic. Made-up data only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  adminAuditsCsv,
  adminDisplayName,
  approveCheck,
  auditDateLabel,
  auditDetailedMessage,
  auditMonthClosesAt,
  auditMonthIsOver,
  auditMonthOpeningDay,
  auditsBehindTheirMonth,
  auditNotificationBody,
  auditStatusOf,
  ceoFieldsWrite,
  filterAudits,
  formBreakdownRows,
  headerStats,
  leaderFinalPayPreview,
  leaderFinalPayUsd,
  mergeMonthAudits,
  monthsBetween,
  orderMonthAudits,
  pageCount,
  pageOf,
  parseAdminAudit,
  parseTeacherAudit,
  parseUsdAmount,
  pendingMakeupAdminDecisionsCount,
  penaltyDisplay,
  periodLabel,
  periodMonths,
  sortedLeaders,
  statusBadge,
  teacherAuditsCsv,
  teacherUidFromStoredAudit,
  totalPaymentLabel,
  unauditedTeachers,
  unresolvedAdminIds,
  withResolvedNames,
  amountFieldText,
  TEACHER_CSV_HEADER,
} from "../adminAudit.ts";

test("parseUsdAmount: blank means no amount", () => {
  assert.equal(parseUsdAmount(null), 0);
  assert.equal(parseUsdAmount(""), 0);
  assert.equal(parseUsdAmount("   "), 0);
});

test("parseUsdAmount: plain numbers, currency signs and words", () => {
  assert.equal(parseUsdAmount("1500"), 1500);
  assert.equal(parseUsdAmount("1500.5"), 1500.5);
  assert.equal(parseUsdAmount("0.75"), 0.75);
  assert.equal(parseUsdAmount("$1500"), 1500);
  assert.equal(parseUsdAmount("1500$"), 1500);
  assert.equal(parseUsdAmount("1500 USD"), 1500);
  assert.equal(parseUsdAmount("US$ 1,500.00"), 1500);
  assert.equal(parseUsdAmount("300 dollars"), 300);
});

test("parseUsdAmount: thousands separators and decimal marks", () => {
  assert.equal(parseUsdAmount("1,500"), 1500);
  assert.equal(parseUsdAmount("1 500"), 1500);
  assert.equal(parseUsdAmount("1 500"), 1500);
  assert.equal(parseUsdAmount("1'500"), 1500);
  assert.equal(parseUsdAmount("1,500,000"), 1500000);
  assert.equal(parseUsdAmount("1.500.000"), 1500000);
  assert.equal(parseUsdAmount("1500,50"), 1500.5);
  assert.equal(parseUsdAmount("1500,5"), 1500.5);
  assert.equal(parseUsdAmount("1,500.50"), 1500.5);
  assert.equal(parseUsdAmount("1.500,50"), 1500.5);
  assert.equal(parseUsdAmount("1 500,50 $"), 1500.5);
});

test("parseUsdAmount: rounds to cents", () => {
  assert.ok(Math.abs(parseUsdAmount("10.006")! - 10.01) < 1e-9);
  assert.ok(Math.abs(parseUsdAmount("10.004")! - 10.0) < 1e-9);
});

test("parseUsdAmount: text that is not one amount is refused", () => {
  for (const bad of ["abc", "$", "-50", "100-200", "1,50,0", "1.5.0", "1,500.50.2"]) assert.equal(parseUsdAmount(bad), null, bad);
});

const teacherDoc = (over: Record<string, unknown> = {}) => ({
  userId: "t1",
  teacherName: "Teacher One",
  teacherEmail: "one@example.com",
  yearMonth: "2026-10",
  overallScore: 75,
  status: "completed",
  totalHoursTaught: 12.34,
  totalClassesCompleted: 9,
  hoursTaughtBySubject: { Quran: 10, Arabic: 2.34 },
  paymentSummary: { totalGrossPayment: 100, totalNetPayment: 90 },
  ...over,
});

test("teacher uid: userId, then oderId, then the doc id before the last underscore", () => {
  assert.equal(teacherUidFromStoredAudit({ userId: "u", oderId: "o" }, "x_2026-10"), "u");
  assert.equal(teacherUidFromStoredAudit({ oderId: "o" }, "x_2026-10"), "o");
  assert.equal(teacherUidFromStoredAudit({}, "abc_def_2026-10"), "abc_def");
});

test("status names: known parse, unknown falls back to pending", () => {
  assert.equal(auditStatusOf("coachSubmitted"), "coachSubmitted");
  assert.equal(auditStatusOf("not_a_real_status"), "pending");
  assert.equal(auditStatusOf(undefined), "pending");
});

test("strict policy makeup gate: undecided makeups block before Nov 2026 only", () => {
  const undecided = [{ acceptanceKind: "missed_shift_linked" }, { acceptanceKind: "no_timesheet_makeup", makeupApprovalStatus: "" }];
  const a = (ym: string) => ({ yearMonth: ym, detailedForms: undecided, detailedFormsNoSchedule: [{ acceptanceKind: "missed_shift_linked", makeupApprovalStatus: "Approved" }] });
  assert.equal(pendingMakeupAdminDecisionsCount(a("2026-10")), 2);
  assert.equal(pendingMakeupAdminDecisionsCount(a("2026-11")), 0);
  assert.equal(pendingMakeupAdminDecisionsCount(a("2026-12")), 0);
});

test("month query order: docs without overallScore drop out, score desc, ties by id", () => {
  const list = [parseTeacherAudit(teacherDoc({ overallScore: 50 }), "b_2026-10"), parseTeacherAudit(teacherDoc({ overallScore: 50 }), "a_2026-10"), parseTeacherAudit(teacherDoc({ overallScore: 80 }), "c_2026-10"), parseTeacherAudit(teacherDoc({ overallScore: undefined }), "d_2026-10")];
  assert.deepEqual(orderMonthAudits(list).map((a) => a.id), ["c_2026-10", "a_2026-10", "b_2026-10"]);
  const merged = mergeMonthAudits([[parseTeacherAudit(teacherDoc({ yearMonth: "2026-09", overallScore: 90 }), "x")], [parseTeacherAudit(teacherDoc({ yearMonth: "2026-10", overallScore: 10 }), "y")]]);
  assert.deepEqual(merged.map((a) => a.id), ["y", "x"]);
});

test("period: months, ranges and labels", () => {
  const months = periodMonths(new Date(2026, 0, 15));
  assert.equal(months.length, 24);
  assert.equal(months[0], "2026-01");
  assert.equal(months[1], "2025-12");
  assert.deepEqual(monthsBetween("2026-11", "2026-09"), ["2026-09", "2026-10", "2026-11"]);
  assert.equal(periodLabel("one_month", "2026-11", "2026-11", "All time"), "Nov 2026");
  assert.equal(periodLabel("two_months", "2026-10", "2026-11", "All time"), "Oct 2026 – Nov 2026");
  assert.equal(periodLabel("custom", "2026-10", "2026-10", "All time"), "Oct 2026");
  assert.equal(periodLabel("all_time", "", "", "All time"), "All time");
  assert.equal(auditDateLabel("2026-11"), "Nov 1, 2026");
});

test("header: count, average score, payment (net, else gross), pending + submitted", () => {
  const audits = [
    parseTeacherAudit(teacherDoc({ overallScore: 80, status: "pending" }), "a"),
    parseTeacherAudit(teacherDoc({ overallScore: 60, status: "coachSubmitted", paymentSummary: { totalGrossPayment: 50, totalNetPayment: 0 } }), "b"),
    parseTeacherAudit(teacherDoc({ overallScore: 70, paymentSummary: undefined }), "c"),
  ];
  const h = headerStats(audits);
  assert.equal(h.teachers, 3);
  assert.equal(h.avgScore, 70);
  assert.equal(h.totalPayment, 140);
  assert.equal(h.pending, 2);
  assert.equal(totalPaymentLabel(0), "$0.00");
  assert.equal(totalPaymentLabel(140), "$140.00");
});

test("filters, search, sort and pages", () => {
  const audits = Array.from({ length: 23 }, (_, i) => parseTeacherAudit(teacherDoc({ userId: `t${i}`, teacherName: `Name ${String(i).padStart(2, "0")}`, overallScore: i }), `t${i}_2026-10`));
  const base = { teacherId: null, status: "all", tier: "all", search: "", sortColumn: null, sortAscending: true } as const;
  assert.equal(filterAudits(audits, base).length, 23);
  assert.deepEqual(filterAudits(audits, { ...base, teacherId: "t3" }).map((a) => a.id), ["t3_2026-10"]);
  assert.deepEqual(filterAudits(audits, { ...base, search: "Name 07" }).map((a) => a.id), ["t7_2026-10"]);
  const byScoreDesc = filterAudits(audits, { ...base, sortColumn: "score", sortAscending: false });
  assert.equal(byScoreDesc[0].overallScore, 22);
  assert.equal(pageCount(23), 3);
  assert.equal(pageOf(byScoreDesc, 2).length, 3);
  assert.equal(pageOf(byScoreDesc, 5).length, 0);
});

test("status badges", () => {
  assert.deepEqual(statusBadge("pending"), { label: "Pending Review", color: "#F59E0B" });
  assert.equal(statusBadge("ceoApproved").label, "ceoApproved");
});

test("teacher CSV: same header, columns and escaping as the Flutter export", () => {
  // The audit date goes out unquoted, as Flutter writes it (its comma splits the cell).
  const a = parseTeacherAudit(
    teacherDoc({ teacherName: 'One, "Q"', reviewChain: { coachReview: { notes: "good\nwork" }, ceoReview: { notes: "" } } }),
    "t1_2026-10",
  );
  const b = parseTeacherAudit(teacherDoc({ paymentSummary: undefined, hoursTaughtBySubject: {} }), "t2_2026-10");
  const csv = teacherAuditsCsv([a, b]);
  const lines = csv.split("\n");
  assert.equal(lines[0], TEACHER_CSV_HEADER);
  assert.equal(lines[1], '"One, ""Q""",one@example.com,Quran,Oct 1, 2026,75.0,completed,12.3,9,$90.00,"good');
  assert.equal(lines[2], 'work",,');
  assert.equal(lines[3], 'Teacher One,one@example.com,N/A,Oct 1, 2026,75.0,completed,12.3,9,$0.00,,,');
  assert.ok(!csv.endsWith("\n"));
  assert.equal(teacherAuditsCsv([]), TEACHER_CSV_HEADER);
});

const leaderDoc = (over: Record<string, unknown> = {}) => ({
  adminId: "L1",
  adminName: "Leader Bee",
  adminEmail: "bee@example.com",
  yearMonth: "2026-11",
  overallScore: 82,
  formComplianceScore: 90.7,
  formsBreakdown: { f1: 2, f2: 5 },
  avgTaskCompletionDays: 1.234,
  ceoNotes: "line1\nline2 ",
  leaderBasePayUsd: 300,
  ceoBonusMonthlyUsd: 50,
  ceoPaycutMonthlyUsd: 20,
  ...over,
});

test("leader pay: final = pay + bonus − cut, never below zero; locked once approved", () => {
  const a = parseAdminAudit(leaderDoc(), "L1_2026-11");
  assert.equal(a.formComplianceScore, 90);
  assert.equal(leaderFinalPayUsd(a), 330);
  assert.equal(leaderFinalPayUsd({ leaderBasePayUsd: 10, ceoBonusMonthlyUsd: 0, ceoPaycutMonthlyUsd: 50 }), 0);
  assert.equal(leaderFinalPayPreview(a, { basePay: "$1,000", bonus: "abc", paycut: "100" }), 900);
  const locked = parseAdminAudit(leaderDoc({ leaderPayStatus: "approved", leaderNetPayUsd: 123.45 }), "L1_2026-11");
  assert.equal(leaderFinalPayPreview(locked, { basePay: "999", bonus: "", paycut: "" }), 123.45);
  assert.equal(amountFieldText(0), "");
  assert.equal(amountFieldText(1500), "1500.00");
});

test("leader save payload matches updateCeoWrittenFields; bad amounts stop it", () => {
  assert.deepEqual(ceoFieldsWrite({ ceoNotes: "n", basePay: "$1,500", bonus: "", paycut: "20", rationale: "r" }), {
    ceoNotes: "n",
    ceoBonusMonthlyUsd: 0,
    ceoPaycutMonthlyUsd: 20,
    ceoAdjustmentRationale: "r",
    leaderBasePayUsd: 1500,
  });
  assert.equal(ceoFieldsWrite({ ceoNotes: "", basePay: "-5", bonus: "", paycut: "", rationale: "" }), null);
  assert.equal(approveCheck("abc"), "invalidAmount");
  assert.equal(approveCheck(""), "needsPay");
  assert.equal(approveCheck("10"), "ok");
});

test("leader names: dropdown order, fallback names for unresolved ids", () => {
  const list = [parseAdminAudit(leaderDoc({ adminName: "zed" }), "1"), parseAdminAudit(leaderDoc({ adminName: "Amy" }), "2"), parseAdminAudit(leaderDoc({ adminId: "L9", adminName: "L9", adminEmail: "" }), "3")];
  assert.deepEqual(sortedLeaders(list).map((a) => a.id), ["2", "3", "1"]);
  assert.deepEqual(unresolvedAdminIds(list), ["L9"]);
  const resolved = withResolvedNames(list, { L9: { first_name: " Kay ", last_name: "", email: "kay@example.com" } });
  assert.equal(resolved[2].adminName, "Kay");
  assert.equal(resolved[2].adminEmail, "kay@example.com");
  assert.equal(adminDisplayName({ email: "sam@example.com" }, "x"), "sam");
  assert.equal(adminDisplayName({}, "x"), "x");
});

test("form breakdown: most submitted first", () => {
  assert.deepEqual(formBreakdownRows(parseAdminAudit(leaderDoc(), "L")), [["f2", 5], ["f1", 2]]);
});

test("leader CSV: same columns, trailing newline, notes on one line", () => {
  const csv = adminAuditsCsv([parseAdminAudit(leaderDoc(), "L1_2026-11")]);
  assert.equal(
    csv,
    "admin_name,admin_email,year_month,overall_score_pct,form_compliance_pct,task_efficiency_pct,forms_submitted,tasks_completed,tasks_assigned_total,tasks_overdue,tasks_acknowledged,tasks_created_by_admin,avg_completion_days,sub_tasks_ratio_pct,forms_breakdown,ceo_notes\n" +
      "Leader Bee,bee@example.com,2026-11,82,90,0,0,0,0,0,0,0,1.23,0,f1:2|f2:5,line1 line2\n",
  );
});

test("notification body uses the audit status text", () => {
  const body = auditNotificationBody("en", "2026-04", "completed")!;
  assert.ok(body.includes("Monthly audit update") && body.includes("2026-04") && body.includes("finalized"));
  assert.equal(auditNotificationBody("en", "2026-04", "pending"), null);
  assert.ok(auditNotificationBody("fr", "2026-04", "coachSubmitted")!.startsWith("Mise à jour de l'audit mensuel - 2026-04"));
});

test("detailed message: snapshot totals, N/A without a payment summary", () => {
  const noPay = auditDetailedMessage(parseTeacherAudit(teacherDoc({ paymentSummary: undefined }), "t1_2026-04"), "en");
  assert.ok(noPay.includes("Teacher One") && noPay.includes("Payment summary") && noPay.includes("6) Final amount: N/A"));
  const withPay = auditDetailedMessage(
    parseTeacherAudit(
      teacherDoc({
        paymentSummary: {
          totalPenalties: 5,
          totalBonuses: 0,
          adminAdjustment: -2,
          adjustmentReason: "late report",
          coachAdjustmentLines: [{ type: "penalty", amount: 3, reason: "x", penalty_reason: "conduct", penalty_note: "rude" }],
          advancePayments: [{ amount: 10 }],
        },
      }),
      "t1",
    ),
    "en",
  );
  assert.ok(withPay.includes("- Admin adjustment: -$2.00 (Other: late report)"));
  assert.ok(withPay.includes("  - -$3.00 (Conduct: rude)"));
  assert.ok(withPay.includes("- Total adjustments impact: -$10.00"));
  assert.ok(withPay.includes("5) Advance payment deduction: -$10.00"));
  assert.ok(withPay.includes("6) Final amount: $-20.00"));
  assert.equal(penaltyDisplay("fr", "late_clock_in", ""), "Retard au pointage");
});

test("an audit month closes when the next one starts in New York", () => {
  assert.equal(auditMonthIsOver("2026-12", new Date("2027-01-01T04:59:59Z")), false);
  assert.equal(auditMonthIsOver("2026-12", new Date("2027-01-01T05:00:00Z")), true);
  assert.equal(auditMonthIsOver("2026-11", new Date("2026-12-20T12:00:00Z")), true);
  assert.equal(auditMonthIsOver("", new Date("2026-12-20T12:00:00Z")), true);
  assert.deepEqual(auditMonthOpeningDay("2026-12"), new Date(2027, 0, 1));
});

test("a month closes at midnight in New York, summer or winter time", () => {
  // December ends in winter time (UTC-5); October ends the night before the
  // clocks go back, still in summer time (UTC-4).
  assert.equal(auditMonthClosesAt("2026-12")?.toISOString(), "2027-01-01T05:00:00.000Z");
  assert.equal(auditMonthClosesAt("2026-10")?.toISOString(), "2026-11-01T04:00:00.000Z");
  assert.equal(auditMonthClosesAt("2026-03")?.toISOString(), "2026-04-01T04:00:00.000Z");
  assert.equal(auditMonthClosesAt("next month"), null);
});

test("an audit worked out before its month ended is behind, until it is approved", () => {
  const stamp = (iso: string) => ({ toDate: () => new Date(iso) });
  const audit = (id: string, over: Record<string, unknown>) => parseTeacherAudit(teacherDoc({ yearMonth: "2026-11", status: "coachSubmitted", ...over }), `${id}_2026-11`);
  const now = new Date("2026-12-27T15:00:00Z");
  const list = [
    // Generated on the last morning of the month: that day's classes are missing.
    audit("early", { userId: "early", metricsComputedAt: stamp("2026-11-30T15:00:00Z") }),
    // Worked out again after the month ended.
    audit("fresh", { userId: "fresh", metricsComputedAt: stamp("2026-12-01T06:00:00Z") }),
    // Approved audits are worked out again at approval and are left alone.
    audit("paid", { userId: "paid", status: "completed", metricsComputedAt: stamp("2026-11-30T15:00:00Z") }),
    // No calculation time recorded: a review in the new month moved
    // lastUpdated, which says nothing about when the hours were worked out.
    audit("reviewed", { userId: "reviewed", lastUpdated: stamp("2026-12-06T00:00:00Z") }),
  ];
  assert.deepEqual(auditsBehindTheirMonth(list, now).map((a) => a.teacherId), ["early", "reviewed"]);
  // While the month is still running nothing is behind: classes are still to come.
  assert.deepEqual(auditsBehindTheirMonth(list, new Date("2026-11-30T20:00:00Z")), []);
});

test("teachers with clocked hours and no audit come from the pay check, until they have one", () => {
  const report = {
    ranAt: "2026-12-21T13:00:00.000Z",
    months: [
      { yearMonth: "2026-10", mismatches: [{ uid: "october", name: "October Only", clocked: 3, audited: null }] },
      {
        yearMonth: "2026-11",
        mismatches: [
          { uid: "short", name: "Has Audit", clocked: 10, audited: 8, gap: 2 },
          { uid: "none_small", name: "Small Gap", clocked: 5.23, audited: null },
          { uid: "none_big", name: "Big Gap", clocked: 7.58, audited: null },
          { uid: "gone", name: "gone (deleted account)", clocked: 4, audited: null },
          { uid: "since", name: "Since Generated", clocked: 6, audited: null },
        ],
      },
    ],
  };
  assert.deepEqual(unauditedTeachers(report, "2026-11", new Set(["since"])), [
    { teacherId: "none_big", name: "Big Gap", hours: 7.58 },
    { teacherId: "none_small", name: "Small Gap", hours: 5.23 },
  ]);
  assert.deepEqual(unauditedTeachers(report, "2026-12", new Set()), []);
  assert.deepEqual(unauditedTeachers(null, "2026-11", new Set()), []);
});
