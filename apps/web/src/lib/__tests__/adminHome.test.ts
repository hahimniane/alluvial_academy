import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  ADMIN_HOME_MESSAGE_SOURCE,
  ADMIN_HOME_SCREENS,
  LEADER_SHIFT_CATEGORIES,
  announcementAuthorName,
  announcementCreateFields,
  announcementDraftProblem,
  announcementFacts,
  dartDayLabel,
  dartString,
  desktopFirstName,
  endOfChosenDay,
  formatHourMinute,
  formatMonthDayTime,
  greetingFor,
  isLongAnnouncement,
  leaderInitials,
  leaderMonthRange,
  leaderScheduleLine,
  leaderShiftFromDoc,
  leaderTileWidth,
  leaderTimesheetFromDoc,
  matchesLeaderCategoryFilter,
  mobileFirstName,
  myLeaderMetrics,
  navigateMessage,
  overdueTaskLines,
  pendingTimesheetLine,
  roleDisplayName,
  roleGradient,
  roleWelcomeMessage,
  showUntilBounds,
  studentApplicantLines,
  submissionLine,
  summarizeLeaders,
  teacherApplicantLine,
  upcomingShiftLine,
  type LeaderShift,
  type LeaderTimesheet,
} from "../adminHome.ts";
import type { Announcement } from "../announcements.ts";

const ts = (date: Date) => ({ toDate: () => date, seconds: Math.floor(date.getTime() / 1000), nanoseconds: 0 });
const local = (y: number, m: number, d: number, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

test("navigation messages only name the sections the home cards open", () => {
  assert.deepEqual(navigateMessage("frame-1", 7), { source: ADMIN_HOME_MESSAGE_SOURCE, frame: "frame-1", type: "navigate", screenIndex: 7 });
  assert.equal(navigateMessage("frame-1", 13), null);
  assert.equal(navigateMessage("", 7), null);
  assert.deepEqual(Object.values(ADMIN_HOME_SCREENS).sort((a, b) => a - b), [3, 6, 7, 11, 16, 17, 24, 28]);
});

test("Dart string and day helpers", () => {
  assert.equal(dartString(null), "");
  assert.equal(dartString(5), "5");
  assert.equal(dartString(true), "true");
  assert.equal(dartString({ toDate: () => new Date(0), seconds: 12, nanoseconds: 0 }), "Timestamp(seconds=12, nanoseconds=0)");
  assert.equal(dartDayLabel(local(2026, 3, 4, 23, 59)), "2026-03-04");
  assert.equal(dartDayLabel(null), "");
  assert.equal(formatHourMinute(local(2026, 1, 1, 0, 5)), "12:05 AM");
  assert.equal(formatHourMinute(local(2026, 1, 1, 13, 30)), "1:30 PM");
  assert.equal(formatMonthDayTime(local(2026, 9, 7, 12, 0)), "Sep 7, 12:00 PM");
});

test("welcome header follows the active role, English as in Flutter", () => {
  assert.equal(roleDisplayName("admin"), "Administrator");
  assert.equal(roleDisplayName("super_admin"), "Super Administrator");
  assert.equal(roleDisplayName(null), "User");
  assert.deepEqual(roleGradient("admin"), ["#667EEA", "#764BA2"]);
  // Only plain admin has its own colours; super admins get the default grey.
  assert.deepEqual(roleGradient("super_admin"), ["#6C757D", "#495057"]);
  assert.equal(roleWelcomeMessage("admin"), "Manage your educational institution with powerful admin tools.");
  assert.equal(roleWelcomeMessage("super_admin"), "Welcome to Alluwal Education Hub.");
  assert.equal(greetingFor(0), "Good morning");
  assert.equal(greetingFor(12), "Good afternoon");
  assert.equal(greetingFor(17), "Good evening");
  assert.equal(greetingFor(21), "Good night");
  assert.equal(desktopFirstName({ first_name: "Zed" }), "Zed");
  assert.equal(desktopFirstName(null), "User");
  assert.equal(desktopFirstName({ first_name: "" }), "");
  assert.equal(mobileFirstName({ name: "Zed Q" }), "Zed Q");
  assert.equal(mobileFirstName({}), "Admin");
});

test("pending timesheet rows: student, else subject, else Pending; then the date", () => {
  assert.equal(pendingTimesheetLine({ student_name: "Kid A", date: "2026-12-01" }), "Kid A • 2026-12-01");
  assert.equal(pendingTimesheetLine({ subject: "Quran" }), "Quran");
  assert.equal(pendingTimesheetLine({ student_name: "" , subject: "Quran" }), "Pending");
  assert.equal(pendingTimesheetLine({}), "Pending");
});

test("overdue tasks skip any status containing done, keep five", () => {
  const due = ts(local(2026, 11, 30, 9));
  const docs = [
    { title: "A", status: "TaskStatus.done", dueDate: due },
    { title: "B", status: "TaskStatus.todo", dueDate: due },
    { status: "TaskStatus.inProgress" },
    { title: "D", status: "DONE" },
    ...Array.from({ length: 6 }, (_, i) => ({ title: `T${i}` })),
  ];
  const lines = overdueTaskLines(docs);
  assert.equal(lines.length, 5);
  assert.deepEqual(lines.slice(0, 3), ["B • Due 2026-11-30", "Task", "T0"]);
});

test("submission and upcoming class rows", () => {
  assert.equal(submissionLine({ formTitle: "Daily", submittedAt: ts(local(2026, 12, 6, 22)) }), "Daily • 2026-12-06");
  assert.equal(submissionLine({ form_title: "Weekly" }), "Weekly");
  assert.equal(submissionLine({ formTitle: "" }), "Form");
  assert.equal(submissionLine({}), "Form");
  assert.equal(upcomingShiftLine({ student_names: ["Kid A", "Kid B"], subject_display_name: "Quran", subject: "quran", shift_start: ts(local(2026, 12, 8, 7)) }), "Kid A • Quran • 2026-12-08");
  assert.equal(upcomingShiftLine({ subject: "arabic" }), "Shift • arabic");
  assert.equal(upcomingShiftLine({}), "Shift");
});

test("student applicants: newest submittedAt first, undated last, five shown", () => {
  const docs = [
    { studentName: "Old", programTitle: "Quran", metadata: { submittedAt: ts(local(2026, 1, 1)) } },
    { student: { name: "Undated" } },
    { student: { name: "New" }, subject: "Arabic", metadata: { submittedAt: ts(local(2026, 6, 1)) } },
    {},
  ];
  assert.deepEqual(studentApplicantLines(docs), ["New • Arabic", "Old • Quran", "Undated", "Student"]);
  assert.equal(studentApplicantLines(Array.from({ length: 9 }, () => ({}))).length, 5);
});

test("teacher applicants: name, else email, else Applicant", () => {
  assert.equal(teacherApplicantLine({ first_name: "Zed", lastName: "Q" }), "Zed Q");
  assert.equal(teacherApplicantLine({ email: "z@test.invalid" }), "z@test.invalid");
  assert.equal(teacherApplicantLine({}), "Applicant");
});

test("leader duties: teaching, cancelled and incomplete classes are not duties", () => {
  const start = ts(local(2026, 12, 3, 9));
  const end = ts(local(2026, 12, 3, 10));
  assert.equal(leaderShiftFromDoc("a", { teacher_id: "L1", shift_start: start, shift_end: end }), null);
  assert.equal(leaderShiftFromDoc("a", { shift_category: "teaching", teacher_id: "L1", shift_start: start, shift_end: end }), null);
  assert.equal(leaderShiftFromDoc("a", { shift_category: "leadership", status: "cancelled", teacher_id: "L1", shift_start: start, shift_end: end }), null);
  assert.equal(leaderShiftFromDoc("a", { shift_category: "leadership", shift_start: start, shift_end: end }), null);
  assert.equal(leaderShiftFromDoc("a", { shift_category: "  ", teacher_id: "L1", shift_start: start, shift_end: end }), null);
  const duty = leaderShiftFromDoc("a", { category: "leadership", teacher_id: " L1 ", shift_start: start, shift_end: end });
  assert.equal(duty?.leaderId, "L1");
  assert.equal(duty?.leaderName, "L1");
  assert.equal(leaderShiftFromDoc("a", { shift_category: "leadership", teacher_id: "L1", teacherName: " Zed ", shift_start: start, shift_end: end })?.leaderName, "Zed");
  assert.equal(leaderTimesheetFromDoc({}), null);
  assert.deepEqual(leaderTimesheetFromDoc({ shift_id: "s", clock_in_time: ts(local(2026, 1, 1)), clock_in_status: "late" }), {
    shiftId: "s",
    clockIn: local(2026, 1, 1),
    clockOut: null,
    clockInStatus: "late",
  });
});

test("leader month range is the local calendar month, end exclusive", () => {
  const { start, end } = leaderMonthRange(local(2026, 12, 7, 15));
  assert.deepEqual([start, end], [local(2026, 12, 1), local(2027, 1, 1)]);
});

test("leader summaries mirror LeaderAttendanceService.summarize", () => {
  const at = local(2026, 12, 7, 12, 0);
  const shift = (id: string, leaderId: string, leaderName: string, sh: number, sm: number, eh: number, day = 7): LeaderShift => ({
    id,
    leaderId,
    leaderName,
    start: local(2026, 12, day, sh, sm),
    end: local(2026, 12, day, eh, 0),
  });
  const shifts = [
    shift("p1", "A", "Amy", 9, 0, 10, 1), // past, clocked in late by status, completed
    shift("p2", "A", "Amy", 9, 0, 10, 2), // past, no clock-in: absence
    shift("now", "A", "Amy", 11, 0, 13), // current, open clock: working
    shift("b1", "B", "bob", 11, 50, 13), // current, 10 min in, no clock-in: late now
    shift("c1", "C", "Cat", 11, 57, 13), // current, 3 min in: awaiting
    shift("d1", "D", "Dan", 15, 0, 16, 9), // future: scheduled later
    shift("d0", "D", "Dan", 15, 0, 16, 8), // nearer future becomes the next one
    shift("e1", "E", "Eve", 9, 0, 10, 1), // past and clocked in on time
  ];
  const sheets: LeaderTimesheet[] = [
    { shiftId: "p1", clockIn: local(2026, 12, 1, 9, 2), clockOut: local(2026, 12, 1, 10), clockInStatus: "late" },
    { shiftId: "now", clockIn: local(2026, 12, 7, 11, 1), clockOut: null, clockInStatus: null },
    { shiftId: "e1", clockIn: local(2026, 12, 1, 9, 6), clockOut: null, clockInStatus: null },
  ];
  const summaries = summarizeLeaders(shifts, sheets, at);
  assert.deepEqual(
    summaries.map((s) => [s.leaderName, s.liveState]),
    [
      ["bob", "lateNow"],
      ["Cat", "awaitingClockIn"],
      ["Amy", "working"],
      ["Dan", "scheduledLater"],
      ["Eve", "offDuty"],
    ],
  );
  const amy = summaries.find((s) => s.leaderId === "A")!;
  assert.deepEqual([amy.scheduledShifts, amy.completedShifts, amy.absences, amy.lateClockIns], [3, 1, 1, 1]);
  assert.equal(leaderScheduleLine(amy).key, "until");
  assert.equal(leaderScheduleLine(amy).time, "1:00 PM");
  const dan = summaries.find((s) => s.leaderId === "D")!;
  assert.deepEqual(leaderScheduleLine(dan), { key: "shiftAt", time: "Dec 8, 3:00 PM" });
  const eve = summaries.find((s) => s.leaderId === "E")!;
  // Clocked in 6 minutes after the start: late by the 5-minute tolerance.
  assert.deepEqual([eve.lateClockIns, eve.absences, eve.completedShifts], [1, 0, 0]);
  assert.deepEqual(leaderScheduleLine(eve), { key: "none", time: "" });
  assert.deepEqual(myLeaderMetrics(summaries, "nobody").scheduledShifts, 0);
  assert.equal(myLeaderMetrics(summaries, "A"), amy);
});

test("leader initials and metric tile widths", () => {
  assert.equal(leaderInitials("  zed  quinn "), "ZQ");
  assert.equal(leaderInitials("zed"), "Z");
  assert.equal(leaderInitials(""), "?");
  assert.equal(leaderTileWidth(1000), 241);
  assert.equal(leaderTileWidth(2000), 260);
  assert.equal(leaderTileWidth(400), 194);
  assert.equal(leaderTileWidth(200), 120);
});

const announcement = (patch: Partial<Announcement>): Announcement => ({
  id: "a1",
  title: "T",
  body: "",
  audience: ["teacher", "student", "parent", "admin"],
  pinned: false,
  expiresAt: null,
  createdAt: null,
  createdByName: "",
  status: "published",
  reactionCounts: { like: 0, love: 0, dua: 0, celebrate: 0, clap: 0 },
  replyCount: 0,
  ...patch,
});

test("announcement facts: everyone or the groups, pinned, until/ended", () => {
  const now = local(2026, 12, 7);
  assert.deepEqual(announcementFacts(announcement({}), now), [{ kind: "everyone" }]);
  const until = local(2026, 12, 10, 23, 59);
  assert.deepEqual(announcementFacts(announcement({ audience: ["teacher", "parent"], pinned: true, expiresAt: until }), now), [
    { kind: "audience", roles: ["teacher", "parent"] },
    { kind: "pinned" },
    { kind: "shownUntil", date: until },
  ]);
  const past = local(2026, 12, 1);
  assert.deepEqual(announcementFacts(announcement({ expiresAt: past }), now)[1], { kind: "ended", date: past });
});

test("long announcements fold past 220 characters or 4 line breaks", () => {
  assert.equal(isLongAnnouncement("x".repeat(220)), false);
  assert.equal(isLongAnnouncement("x".repeat(221)), true);
  assert.equal(isLongAnnouncement("a\nb\nc\nd"), false);
  assert.equal(isLongAnnouncement("a\nb\nc\nd\ne"), true);
});

test("announcement draft problems, in Flutter's order", () => {
  assert.equal(announcementDraftProblem(" ", "b", ["teacher"]), "titleMissing");
  assert.equal(announcementDraftProblem("x".repeat(121), "b", ["teacher"]), "titleTooLong");
  assert.equal(announcementDraftProblem("t", "  ", ["teacher"]), "bodyMissing");
  assert.equal(announcementDraftProblem("t", "x".repeat(2001), ["teacher"]), "bodyTooLong");
  assert.equal(announcementDraftProblem("t", "b", []), "noAudience");
  assert.equal(announcementDraftProblem("t", "b", ["staff"]), "noAudience");
  assert.equal(announcementDraftProblem("t", "b", ["admin"]), null);
});

test("announcement writes the fields AnnouncementService.create writes", () => {
  const until = endOfChosenDay("2026-12-31");
  assert.deepEqual(until, new Date(2026, 11, 31, 23, 59, 59));
  assert.equal(endOfChosenDay(""), null);
  assert.deepEqual(
    announcementCreateFields({ title: "  Hi ", body: " Body ", audience: new Set(["admin", "teacher"]), pinned: true, expiresAt: until, sendPush: false, uid: "u1", authorName: announcementAuthorName({ first_name: " Zed ", last_name: "Q" }) }),
    { title: "Hi", body: "Body", audience: ["teacher", "admin"], pinned: true, expires_at: until, send_push: false, status: "published", created_by: "u1", created_by_name: "Zed Q" },
  );
  assert.equal(announcementAuthorName(null), "");
  assert.deepEqual(showUntilBounds(local(2026, 12, 7, 15)), { min: "2026-12-07", max: "2027-12-08", initial: "2026-12-14" });
});

test("leader month read: the categories are every Flutter ShiftCategory except teaching", () => {
  const enumSource = readFileSync(fileURLToPath(new URL("../../../../../lib/features/shift_management/enums/shift_enums.dart", import.meta.url)), "utf8");
  const body = /enum ShiftCategory \{([^}]*)\}/.exec(enumSource)?.[1] ?? "";
  const dartValues = body
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim().replace(/,$/, ""))
    .filter(Boolean);
  assert.ok(dartValues.includes("teaching"));
  assert.deepEqual([...LEADER_SHIFT_CATEGORIES], dartValues.filter((value) => value !== "teaching"));
  assert.ok(LEADER_SHIFT_CATEGORIES.length <= 30, "Firestore `in` takes at most 30 values");
});

test("leader month read: every duty the cards count passes the category filter; teaching never does", () => {
  const start = ts(local(2026, 12, 3, 9));
  const end = ts(local(2026, 12, 3, 10));
  for (const category of LEADER_SHIFT_CATEGORIES) {
    const data = { shift_category: category, teacher_id: "L1", shift_start: start, shift_end: end };
    assert.equal(matchesLeaderCategoryFilter(data), true, category);
    assert.notEqual(leaderShiftFromDoc("a", data), null, category);
  }
  // Classes the cards never count are not read either.
  for (const data of [
    { shift_category: "teaching", teacher_id: "L1", shift_start: start, shift_end: end },
    { teacher_id: "L1", shift_start: start, shift_end: end },
    { shift_category: null, teacher_id: "L1", shift_start: start, shift_end: end },
    { shift_category: "", teacher_id: "L1", shift_start: start, shift_end: end },
  ]) {
    assert.equal(matchesLeaderCategoryFilter(data), false);
    assert.equal(leaderShiftFromDoc("a", data), null);
  }
  // The filter is a superset on the remaining rules: a cancelled duty is read, then dropped.
  const cancelled = { shift_category: "leadership", status: "cancelled", teacher_id: "L1", shift_start: start, shift_end: end };
  assert.equal(matchesLeaderCategoryFilter(cancelled), true);
  assert.equal(leaderShiftFromDoc("a", cancelled), null);
});

test("leader month read: live and archive queries both carry the category filter", () => {
  const io = readFileSync(fileURLToPath(new URL("../../components/admin-embed/admin-home/adminHomeIo.ts", import.meta.url)), "utf8");
  const fn = /async function monthLeaderShifts[\s\S]*?\n\}/.exec(io)?.[0] ?? "";
  assert.match(fn, /where\("shift_category", "in", \[\.\.\.LEADER_SHIFT_CATEGORIES\]\)/);
  assert.match(fn, /collection\(db, LIVE_SHIFTS\), \.\.\.range/);
  assert.match(fn, /collection\(db, ARCHIVED_SHIFTS\), \.\.\.range/);
});
