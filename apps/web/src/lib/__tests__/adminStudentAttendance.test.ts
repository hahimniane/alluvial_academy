import test from "node:test";
import assert from "node:assert/strict";
import {
  asDouble,
  asInt,
  attendanceWords,
  canMoveNext,
  filterStudents,
  hoursValue,
  initialOf,
  movedReference,
  overviewRequest,
  parseOverview,
  periodLabel,
  ratePercent,
  shortDate,
} from "../adminStudentAttendance.ts";

const answer = {
  success: true,
  generated: false,
  period_type: "monthly",
  period_key: "monthly_2026-11-01",
  period_start: "2026-11-01T00:00:00.000Z",
  period_end: "2026-12-01T00:00:00.000Z",
  students: [
    { student_id: "zz_s1", student_name: "Ada Lane", student_email: "ada@example.test", student_phone: "+1 555 010 1234", total_presence_minutes: 125, total_teacher_overlap_minutes: 120, scheduled_classes: 8, attended_classes: 6, absent_classes: 2, late_classes: 1, attendance_rate: 0.75, punctuality_rate: 0.8333 },
    { student_id: "zz_s2", student_name: "Bo Kim", student_email: "", student_phone: "", total_presence_minutes: "30", scheduled_classes: 4.6, attended_classes: "1", absent_classes: null, late_classes: "x", attendance_rate: 0.125 },
    "not a map",
  ],
  totals: { total_presence_minutes: 155, total_teacher_overlap_minutes: 120, scheduled_classes: 12, attended_classes: 7, absent_classes: 2, late_classes: 1, attendance_rate: 0.5833 },
};

test("reads the callable answer the way StudentAttendanceOverview.fromMap does", () => {
  const o = parseOverview(answer);
  assert.equal(o.periodType, "monthly");
  assert.equal(o.periodStart?.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.equal(o.students.length, 2, "non-map entries are skipped");
  assert.deepEqual(o.students[0], {
    studentId: "zz_s1",
    studentName: "Ada Lane",
    studentEmail: "ada@example.test",
    studentPhone: "+1 555 010 1234",
    totalPresenceMinutes: 125,
    totalTeacherOverlapMinutes: 120,
    scheduledClasses: 8,
    attendedClasses: 6,
    absentClasses: 2,
    lateClasses: 1,
    attendanceRate: 0.75,
    punctualityRate: 0.8333,
  });
  const bo = o.students[1];
  assert.equal(bo.totalPresenceMinutes, 30);
  assert.equal(bo.scheduledClasses, 5, "num.round()");
  assert.equal(bo.attendedClasses, 1);
  assert.equal(bo.absentClasses, 0);
  assert.equal(bo.lateClasses, 0);
  assert.equal(bo.totalTeacherOverlapMinutes, 0);
  assert.deepEqual(o.totals, { totalPresenceMinutes: 155, totalTeacherOverlapMinutes: 120, scheduledClasses: 12, attendedClasses: 7, absentClasses: 2, lateClasses: 1, attendanceRate: 0.5833 });
});

test("an empty or odd answer gives an empty overview, not a crash", () => {
  const o = parseOverview({});
  assert.equal(o.students.length, 0);
  assert.equal(o.periodStart, null);
  assert.equal(o.totals.attendedClasses, 0);
  assert.equal(parseOverview(null).students.length, 0);
});

test("number readers mirror the Dart helpers", () => {
  assert.equal(asInt(2.5), 3);
  assert.equal(asInt(-2.5), -3);
  assert.equal(asInt("7"), 7);
  assert.equal(asInt("7.2"), 0, "int.tryParse rejects decimals");
  assert.equal(asDouble("1.5"), 1.5);
  assert.equal(asDouble(undefined), 0);
});

test("the request carries the period, a UTC ISO reference date and the refresh flag", () => {
  const ref = new Date(Date.UTC(2026, 11, 7, 15, 4, 5));
  assert.deepEqual(overviewRequest("weekly", ref, true), { periodType: "weekly", referenceDate: "2026-12-07T15:04:05.000Z", forceRefresh: true });
});

test("period stepping: seven days, or the first of the month", () => {
  const ref = new Date(2026, 11, 7, 10, 30);
  assert.equal(movedReference("weekly", ref, -1).getTime(), ref.getTime() - 7 * 86_400_000);
  const back = movedReference("monthly", ref, -1);
  assert.deepEqual([back.getFullYear(), back.getMonth(), back.getDate(), back.getHours()], [2026, 10, 1, 0]);
  const jan = movedReference("monthly", new Date(2027, 0, 15), -1);
  assert.deepEqual([jan.getFullYear(), jan.getMonth()], [2026, 11]);
});

test("the forward arrow stops at this week / this month", () => {
  const now = new Date(2026, 11, 7, 12);
  assert.equal(canMoveNext("monthly", new Date(2026, 11, 1), now), false);
  assert.equal(canMoveNext("monthly", new Date(2026, 10, 1), now), true);
  assert.equal(canMoveNext("monthly", new Date(2025, 11, 31), now), true);
  assert.equal(canMoveNext("weekly", now, now), false);
  assert.equal(canMoveNext("weekly", new Date(now.getTime() - 7 * 86_400_000), now), true);
  assert.equal(canMoveNext("weekly", new Date(now.getTime() - 6 * 86_400_000), now), false);
});

test("period label: local start and exclusive end minus one day", () => {
  const start = new Date(2026, 10, 1);
  const end = new Date(2026, 11, 1);
  assert.equal(periodLabel({ periodStart: start, periodEnd: end }, "en"), "Nov 1, 2026 – Nov 30, 2026");
  assert.equal(periodLabel({ periodStart: start, periodEnd: end }, "fr"), "nov. 1, 2026 – nov. 30, 2026");
  assert.equal(periodLabel(null, "en"), "");
  assert.equal(periodLabel({ periodStart: start, periodEnd: null }, "en"), "");
  assert.equal(shortDate(new Date(2026, 1, 3), "fr"), "févr. 3, 2026");
});

test("hours, rate and initial formatting", () => {
  assert.equal(hoursValue(125), "2.1 h");
  assert.equal(hoursValue(0), "0.0 h");
  assert.equal(ratePercent(0.755), "76%");
  assert.equal(ratePercent(0), "0%");
  assert.equal(initialOf("  ada lane"), "A");
  assert.equal(initialOf("   "), "?");
});

test("search matches name, e-mail, phone digits and id", () => {
  const rows = parseOverview(answer).students;
  assert.deepEqual(filterStudents(rows, "").map((r) => r.studentId), ["zz_s1", "zz_s2"]);
  assert.deepEqual(filterStudents(rows, "bo k").map((r) => r.studentId), ["zz_s2"]);
  assert.deepEqual(filterStudents(rows, "ADA@EXAMPLE").map((r) => r.studentId), ["zz_s1"]);
  assert.deepEqual(filterStudents(rows, "555 010 1234").map((r) => r.studentId), ["zz_s1"]);
  assert.deepEqual(filterStudents(rows, "zzs2").map((r) => r.studentId), ["zz_s2"]);
  assert.deepEqual(filterStudents(rows, "nobody").length, 0);
});

test("texts follow the ARB files in both languages", () => {
  assert.equal(attendanceWords("en").title, "Student attendance & class time");
  assert.equal(attendanceWords("en").tracked(3), "3 students tracked");
  assert.equal(attendanceWords("fr").tracked(3), "3 élèves suivis");
  assert.equal(attendanceWords("fr").attended, "Présences");
  assert.equal(attendanceWords("fr").retry, "Réessayer");
});
