import test from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PROGRESS_PERIOD,
  EMPTY_ANALYTICS,
  additionalRows,
  analyticsFromReport,
  asDouble,
  asInt,
  classDetailLine,
  classFromBreakdown,
  classHours,
  classRowSubtitle,
  classSheetHeader,
  classTitle,
  dartRound,
  fmtMins,
  jm,
  percent,
  progressDisplayName,
  rejoinNote,
  reportFromCallable,
  reportRequest,
  statusBreakdown,
  statusStyle,
  timeOrDash,
  topMetrics,
} from "../adminStudentProgress.ts";

const local = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo - 1, d, h, mi);
const iso = (d: Date) => d.toISOString();

test("opens on Monthly, like Flutter", () => {
  assert.equal(DEFAULT_PROGRESS_PERIOD, "monthly");
});

test("callable payload and answer mirror ParentService.getStudentAttendanceReport", () => {
  assert.deepEqual(reportRequest(" zz_s1 ", "weekly", true), { studentId: "zz_s1", periodType: "weekly", forceRefresh: true });
  assert.equal(reportFromCallable(null), null);
  assert.equal(reportFromCallable([]), null);
  assert.equal(reportFromCallable({ success: false, report: { metrics: {} } }), null);
  assert.equal(reportFromCallable({ success: true, report: null }), null);
  assert.deepEqual(reportFromCallable({ success: true, report: { metrics: { scheduled_classes: 1 } } }), { metrics: { scheduled_classes: 1 } });
});

test("no report is the empty state", () => {
  assert.equal(analyticsFromReport(null), EMPTY_ANALYTICS);
  assert.equal(analyticsFromReport(null).hasReport, false);
  assert.equal(analyticsFromReport({}).hasReport, true);
});

test("Dart number parsing", () => {
  assert.equal(asInt(3), 3);
  assert.equal(asInt(2.5), 3);
  assert.equal(asInt(-2.5), -3);
  assert.equal(asInt(" 7 "), 7);
  assert.equal(asInt("7.5"), 0);
  assert.equal(asInt(null), 0);
  assert.equal(asDouble("1.5"), 1.5);
  assert.equal(asDouble(""), null);
  assert.equal(asDouble("x"), null);
  assert.equal(asDouble(true), null);
  assert.equal(dartRound(-0.5), -1);
  assert.equal(dartRound(0.5), 1);
});

test("metrics, stored rates and clamps", () => {
  const a = analyticsFromReport({
    metrics: {
      scheduled_classes: 10,
      attended_classes: 8,
      absent_classes: 2,
      late_classes: 3,
      on_time_classes: 5,
      arrived_before_start_classes: 4,
      student_present_teacher_absent_classes: 1,
      total_joins_before_start_events: 6,
      total_student_presence_minutes: 412.25,
      total_teacher_overlap_minutes: "400.5",
    },
    rates: { attendance_rate: 0.8, punctuality_rate: 1.4, late_rate: -0.2, presence_coverage_rate: 0.915, teacher_overlap_rate: 0.5 },
    averages: { average_join_offset_minutes: -1.25 },
  });
  assert.equal(a.scheduledClasses, 10);
  assert.equal(a.absentClasses, 2);
  assert.equal(a.teacherAbsentIncidents, 1);
  assert.equal(a.joinsBeforeStartEvents, 6);
  assert.equal(a.totalOverlapMinutes, 400.5);
  assert.equal(a.attendanceRate, 0.8);
  assert.equal(a.punctualityRate, 1);
  assert.equal(a.lateRate, 0);
  assert.deepEqual(additionalRows(a), [
    ["Arrived before start (classes)", "4"],
    ["Joined before start (events)", "6"],
    ["Student present / teacher absent", "1"],
    ["Average join offset", "-1.3 min"],
    ["Presence coverage", "92%"],
    ["Teacher overlap", "50%"],
    ["Total presence minutes", "412.3"],
    ["Teacher overlap minutes", "400.5"],
    ["Late rate", "0%"],
  ]);
});

test("missing rates fall back to Flutter's ratios", () => {
  const a = analyticsFromReport({ metrics: { scheduled_classes: 4, attended_classes: 3, on_time_classes: 2, late_classes: 1 } });
  assert.equal(a.attendanceRate, 0.75);
  assert.equal(a.punctualityRate, 2 / 3);
  assert.equal(a.lateRate, 1 / 3);
  const none = analyticsFromReport({ metrics: {} });
  assert.equal(none.attendanceRate, 0);
  assert.equal(none.punctualityRate, 0);
  assert.equal(none.lateRate, 0);
});

test("top tiles and breakdown, in order", () => {
  const a = analyticsFromReport({ metrics: { scheduled_classes: 4, attended_classes: 3, on_time_classes: 2, late_classes: 1, absent_classes: 1, total_student_presence_minutes: 135 } });
  assert.deepEqual(topMetrics(a, "monthly", false), [
    { label: "Your class time", value: "2.3 h", helper: "Monthly", color: "#7C3AED" },
    { label: "Attendance", value: "75%", helper: "3/4 classes", color: "#0E72ED" },
    { label: "On Time", value: "67%", helper: "2/3 attended", color: "#16A34A" },
  ]);
  const fr = topMetrics(a, "weekly", true);
  assert.equal(fr[0].label, "Votre temps de classe");
  assert.equal(fr[0].helper, "Hebdomadaire");
  assert.equal(fr[1].label, "Présence");
  assert.equal(fr[2].label, "On Time");
  assert.deepEqual(statusBreakdown(a).map((m) => `${m.label}=${m.value}`), ["On time=2", "Late=1", "Absent=1", "Attended=3"]);
  assert.equal(classHours(0, true), "0.0 h");
  assert.equal(percent(0.125), "13%");
});

test("class status rule", () => {
  assert.equal(classFromBreakdown({ cancelled: true, attended: true }).status, "cancelled");
  assert.equal(classFromBreakdown({ status: "cancelled" }).status, "cancelled");
  assert.equal(classFromBreakdown({ attended: true }).status, "attended");
  assert.equal(classFromBreakdown({ attended: true, late: true }).status, "late");
  assert.equal(classFromBreakdown({ student_presence_minutes: 2 }).status, "leftEarly");
  assert.equal(classFromBreakdown({ join_events: 1 }).status, "leftEarly");
  assert.equal(classFromBreakdown({ first_join_offset_minutes: 0 }).status, "leftEarly");
  assert.equal(classFromBreakdown({}).status, "missed");
  assert.equal(classFromBreakdown({ attended: "true" }).status, "missed");
});

test("classes newest first, undated last", () => {
  const a = analyticsFromReport({
    shift_breakdown: [
      { shift_id: "zz_a", shift_start_iso: iso(local(2026, 11, 3, 10, 0)) },
      { shift_id: "zz_b" },
      { shift_id: "zz_c", shift_start_iso: iso(local(2026, 11, 20, 10, 0)) },
    ],
  });
  assert.deepEqual(a.classes.map((c) => c.shiftId), ["zz_c", "zz_a", "zz_b"]);
});

test("row texts", () => {
  const start = local(2026, 11, 3, 15, 5);
  const row = classFromBreakdown({
    shift_id: "zz_1",
    subject: "Quran",
    attended: true,
    late: true,
    first_join_offset_minutes: 6.5,
    shift_start_iso: iso(start),
  });
  assert.equal(classTitle(row.subject), "Quran");
  assert.equal(classTitle(""), "Class");
  assert.equal(classRowSubtitle(row), "Tue, Nov 3 · 3:05 PM · Joined 7 min late");
  assert.equal(classDetailLine({ status: "attended", joinOffsetMinutes: null, presenceMinutes: 0 }), "Joined");
  assert.equal(classDetailLine({ status: "attended", joinOffsetMinutes: -2.5, presenceMinutes: 0 }), "Joined 3 min early");
  assert.equal(classDetailLine({ status: "attended", joinOffsetMinutes: 0.4, presenceMinutes: 0 }), "Joined on time");
  assert.equal(classDetailLine({ status: "leftEarly", joinOffsetMinutes: null, presenceMinutes: 0.2 }), "Joined 1 min, left early");
  assert.equal(classDetailLine({ status: "leftEarly", joinOffsetMinutes: null, presenceMinutes: 12.6 }), "Joined 13 min, left early");
  assert.equal(classDetailLine({ status: "missed", joinOffsetMinutes: null, presenceMinutes: 0 }), "Did not join");
  assert.equal(classDetailLine({ status: "cancelled", joinOffsetMinutes: null, presenceMinutes: 0 }), "");
  const cancelled = classFromBreakdown({ cancelled: true, shift_start_iso: iso(start) });
  assert.equal(classRowSubtitle(cancelled), "Tue, Nov 3 · 3:05 PM");
  assert.equal(classRowSubtitle(classFromBreakdown({})), " · Did not join");
  assert.equal(statusStyle("leftEarly").label, "Left early");
  assert.equal(statusStyle("missed").dot, "#EF4444");
});

test("sheet texts", () => {
  const c = classFromBreakdown({
    shift_start_iso: iso(local(2026, 11, 3, 9, 0)),
    shift_end_iso: iso(local(2026, 11, 3, 12, 30)),
    sessions: [
      { join_iso: iso(local(2026, 11, 3, 9, 2)), leave_iso: iso(local(2026, 11, 3, 9, 40)), minutes: 38 },
      { join_iso: "", minutes: "x" },
    ],
  });
  assert.equal(classSheetHeader(c), "Tuesday, November 3 · 9:00 AM – 12:30 PM");
  assert.equal(classSheetHeader({ start: local(2026, 11, 3, 0, 0), end: null }), "Tuesday, November 3 · 12:00 AM");
  assert.equal(classSheetHeader({ start: null, end: null }), "");
  assert.equal(c.sessions[1].join, null);
  assert.equal(c.sessions[1].minutes, 0);
  assert.equal(timeOrDash(null), "—");
  assert.equal(jm(local(2026, 1, 1, 12, 7)), "12:07 PM");
  assert.equal(fmtMins(-3), "0 min");
  assert.equal(fmtMins(59.4), "59 min");
  assert.equal(fmtMins(59.5), "1 h");
  assert.equal(fmtMins(125), "2 h 5 min");
  assert.equal(rejoinNote(1), "");
  assert.equal(rejoinNote(2), "Left and rejoined once");
  assert.equal(rejoinNote(4), "Left and rejoined 3 times");
});

test("header name", () => {
  assert.equal(progressDisplayName({ first_name: " Zed ", last_name: "Test" }), "Zed Test");
  assert.equal(progressDisplayName({ first_name: "Zed" }), "Zed");
  assert.equal(progressDisplayName({}), "Student");
  assert.equal(progressDisplayName(null), "Student");
});
