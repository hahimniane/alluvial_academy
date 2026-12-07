import test from "node:test";
import assert from "node:assert/strict";
import {
  EMPTY_FILTERS,
  applyEnrichment,
  canSubmitReview,
  cardDateText,
  chunks,
  clearedFilters,
  clipWindow,
  computeTeacherPatterns,
  datePickerBounds,
  dedupeAndSortPeople,
  dropReviewFrom,
  dropReviewLabels,
  dropReviewer,
  enrichReport,
  epochTime,
  filterCounts,
  filterReports,
  filtersForMonth,
  hasAdvancedFilters,
  hasAnyFilters,
  joinOffsetText,
  localDropReview,
  markReviewedUpdate,
  mergeHistory,
  mergeReports,
  mergedWindows,
  minutesAfterStart,
  monthEnd,
  monthOptions,
  occasionClock,
  occasionSubject,
  occasionWhen,
  overviewFrom,
  overviewPayload,
  patternsBand,
  periodLabel,
  periodStart,
  personCode,
  personFromDoc,
  personMatches,
  personName,
  presenceDetail,
  presenceForParticipant,
  presenceTargets,
  rawWindowsForSession,
  reportFromAlert,
  reportFromManual,
  reviewActionLabels,
  reviewDraft,
  reviewDropPayload,
  reviewKey,
  reviewerIdentity,
  reviewerLabel,
  sameMonth,
  scheduleText,
  scoreboard,
  shiftIdsOf,
  shiftMetaFromMap,
  spellLine,
  studentPresencesForDisplay,
  summaryText,
  tallyInt,
  toInt,
  visibleTeachers,
  withDateFilter,
  withLocalReview,
  withPickedDate,
  type Filters,
  type NoShowReport,
  type Presence,
  type T,
} from "../adminNoShow.ts";

/** English: fill the {vars}, as tr() does before the locale is French. */
const t: T = (en, vars) => Object.entries(vars ?? {}).reduce((acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)), en.split("|")[0]);
const ts = (d: Date) => ({ toDate: () => d });
const at = (h: number, m = 0, day = 6) => new Date(2026, 11, day, h, m);

test("manual report fields and fallbacks", () => {
  const r = reportFromManual("m1", { shiftName: "  ", isTeacherNoShow: true, teacherId: "t1", createdAt: ts(at(9)), minutesSinceStart: 4.6, shift_start: "2026-12-06T09:00:00Z" });
  assert.equal(r.shiftName, "Unknown Class");
  assert.equal(r.sourceCollection, "no_show_reports");
  assert.equal(r.isTeacherNoShow, true);
  assert.equal(r.isStudentNoShow, false);
  assert.equal(r.status, "pending");
  assert.equal(r.detectedAfterMinutes, 5);
  assert.equal(r.shiftStart?.toISOString(), "2026-12-06T09:00:00.000Z");
  assert.equal(reviewKey(r), "no_show_reports/m1");
  // Neither flag set reads as a student no-show.
  assert.equal(reportFromManual("m2", {}).isStudentNoShow, true);
  const reviewed = reportFromManual("m3", { status: "Reviewed", reviewedBy: "u9", reviewActions: [], review_actions: ["false_alarm"], reviewNote: " ok " });
  assert.equal(reviewed.reviewedBy, "u9");
  assert.deepEqual(reviewed.reviewActions, ["false_alarm"]);
  assert.equal(reviewed.reviewNote, "ok");
});

test("attendance alert fields and class-name fallbacks", () => {
  const a = reportFromAlert("a1", { missing: "Both", class_name: "Amy Bee - Quran - Zed, Yan", first_detected_at: ts(at(9, 5)), updated_at: ts(at(9, 6)), minutes_since_start: "5" });
  assert.equal(a.sourceCollection, "class_attendance_alerts");
  assert.equal(a.isTeacherNoShow, true);
  assert.equal(a.isStudentNoShow, true);
  assert.equal(a.teacherName, "Amy Bee");
  assert.deepEqual(a.studentNames, ["Zed", "Yan"]);
  assert.equal(a.reporterRole, "system");
  assert.equal(a.detectedAfterMinutes, 5);
  assert.equal(a.occurredAt?.getTime(), at(9, 5).getTime());
  // A review date alone makes it reviewed.
  assert.equal(reportFromAlert("a2", { reviewed_at: ts(at(10)) }).status, "reviewed");
  assert.equal(reportFromAlert("a3", { missing: "teacher" }).isStudentNoShow, false);
});

test("toInt / tallyInt / epochTime match Dart", () => {
  assert.equal(toInt(2.5), 3);
  assert.equal(toInt("7"), 7);
  assert.equal(toInt("7.5"), null);
  assert.equal(toInt(""), null);
  assert.equal(tallyInt(9.9), 9);
  assert.equal(tallyInt("x"), 0);
  assert.equal(epochTime(0), null);
  assert.equal(epochTime("1000")?.getTime(), 1000);
});

test("merge both collections newest first, undated last, capped", () => {
  const m = [reportFromManual("m1", { createdAt: ts(at(8)) }), reportFromManual("m0", {})];
  const a = [reportFromAlert("a1", { first_detected_at: ts(at(9)) })];
  assert.deepEqual(mergeReports(m, a).map((r) => r.id), ["a1", "m1", "m0"]);
  assert.deepEqual(mergeReports(m, a, 2).map((r) => r.id), ["a1", "m1"]);
});

test("presence windows: fallbacks, clipping, merging, rounding up", () => {
  const leftAt = ts(at(9, 50));
  assert.deepEqual(
    rawWindowsForSession({ presence_windows: [{ join_at: ts(at(9)), leave_at: ts(at(8)) }, { joinAt: ts(at(9, 10)) }, "junk", {}], left_at: leftAt }).map((w) => [w.joinAt.getHours() * 60 + w.joinAt.getMinutes(), w.leaveAt?.getMinutes()]),
    [[540, 50], [550, 50]],
  );
  assert.equal(rawWindowsForSession({ joined_at: ts(at(9)), left_at: ts(at(8)) })[0].leaveAt, null);
  assert.deepEqual(rawWindowsForSession({}), []);
  const now = at(12);
  assert.equal(clipWindow({ joinAt: at(8), leaveAt: at(8, 30) }, at(9), at(10), now), null);
  const clipped = clipWindow({ joinAt: at(8, 50), leaveAt: null }, at(9), at(10), now);
  assert.equal(clipped?.start.getTime(), at(9).getTime());
  assert.equal(clipped?.end.getTime(), at(10).getTime());
  const merged = mergedWindows([
    { start: at(9, 20), end: at(9, 30) },
    { start: at(9), end: at(9, 10) },
    { start: at(9, 10), end: at(9, 15) },
  ]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].end.getTime(), at(9, 15).getTime());
});

test("presence for a participant: by id, else by role", () => {
  const sessions = [
    { user_id: "s1", role: "student", joined_at: ts(new Date(2026, 11, 6, 9, 3, 30)), left_at: ts(new Date(2026, 11, 6, 9, 10, 1)), join_count: 2 },
    { user_id: "t1", role: "teacher", presence_windows: [{ join_at: ts(at(8, 55)), leave_at: ts(at(9, 20)) }] },
    { role: "participant", joined_at: ts(at(9, 1)), left_at: ts(at(9, 2)) },
  ];
  const s = presenceForParticipant("student", { id: "s1", name: "Zed" }, sessions, at(9), at(10), at(12));
  assert.equal(s.joinCount, 2);
  assert.equal(s.totalPresentMinutes, 7); // 6m31s rounds up
  assert.equal(s.joinOffsetMinutes, 3);
  assert.equal(s.userId, "s1");
  const t1 = presenceForParticipant("teacher", { id: "t1", name: "Amy" }, sessions, at(9), at(10), at(12));
  assert.equal(t1.joinOffsetMinutes, -5);
  assert.equal(t1.totalPresentMinutes, 20);
  assert.equal(t1.joinCount, 1);
  const anon = presenceForParticipant("student", { id: "", name: "Yan" }, sessions, at(9), at(10), at(12));
  assert.equal(anon.joinCount, 3);
  assert.equal(anon.userId, null);
  const none = presenceForParticipant("teacher", { id: "zz", name: "" }, sessions, null, null, at(12));
  assert.equal(none.firstJoinedAt, null);
  assert.equal(none.totalPresentMinutes, 0);
  assert.equal(none.joinOffsetMinutes, null);
});

test("shift meta pairs ids with names; enrich fills times, teacher and students", () => {
  const meta = shiftMetaFromMap({ teacher_id: "t1", teacherName: "Amy", student_ids: ["s1", "s2", " "], student_names: ["Zed"], shift_start: ts(at(9)), shiftEnd: ts(at(10)) });
  assert.deepEqual(meta.students, [{ id: "s1", name: "Zed" }, { id: "s2", name: "" }]);
  const base = reportFromAlert("a1", { shift_id: "sh1", class_name: "Amy - X - Zed", first_detected_at: ts(at(9, 7)) });
  const enriched = enrichReport(base, meta, [], at(12));
  assert.equal(enriched.shiftStart?.getTime(), at(9).getTime());
  assert.equal(enriched.detectedAfterMinutes, 7);
  assert.equal(enriched.teacherPresence?.userId, "t1");
  assert.equal(enriched.studentPresences.length, 2);
  // No shift doc: names from the alert, the teacher from the class name.
  const bare = enrichReport(reportFromManual("m", { shiftName: "Bob - Y", studentNames: ["Q"] }), undefined, [], at(12));
  assert.equal(bare.teacherPresence?.name, "Bob");
  assert.equal(bare.studentPresences[0].name, "Q");
  assert.equal(minutesAfterStart(at(8), at(9)), 0);
  assert.deepEqual(shiftIdsOf([base, base, bare]), ["sh1"]);
  assert.deepEqual(chunks([1, 2, 3], 2), [[1, 2], [3]]);
});

test("history merge keeps measured detail and a newer local review", () => {
  const current = withLocalReview(
    applyEnrichment([reportFromAlert("a1", { shift_id: "s" })], [enrichReport(reportFromAlert("a1", { shift_id: "s" }), shiftMetaFromMap({ teacher_id: "t1" }), [], at(12))])[0],
    "u1",
    { name: "Admin", email: null },
    { actionKeys: ["false_alarm"], actionLabels: ["False alarm/no action needed"], note: "" },
    at(11),
  );
  const history = [reportFromAlert("a1", { shift_id: "s" }), reportFromAlert("a2", {})];
  const merged = mergeHistory(history, [current]);
  assert.equal(merged.length, 2);
  assert.equal(merged[0].status, "reviewed");
  assert.equal(merged[0].reviewedByName, "Admin");
  assert.equal(merged[0].teacherPresence?.userId, "t1");
  // An older local review loses to the stored one.
  const stored = reportFromAlert("a1", { reviewed_at: ts(at(12)), reviewed_by_name: "Other" });
  assert.equal(mergeHistory([stored], [current])[0].reviewedByName, "Other");
});

test("teacher patterns and the band", () => {
  const rs = [
    reportFromManual("1", { teacherId: "t1", teacherName: "Amy", isTeacherNoShow: true }),
    reportFromManual("2", { teacherId: "t1", teacherName: "", isTeacherNoShow: true, status: "reviewed" }),
    reportFromManual("3", { teacherName: "Bob" }),
    reportFromManual("4", { teacherName: "Bob" }),
    reportFromManual("5", { teacherName: "Bob" }),
    reportFromManual("6", { teacherName: "" }),
  ];
  const patterns = computeTeacherPatterns(rs);
  assert.deepEqual(patterns.map((p) => [p.teacherKey, p.teacherNoShows, p.total]), [["t1", 2, 2], ["Bob", 0, 3]]);
  const band = patternsBand(rs);
  assert.deepEqual(band, { total: 6, teacher: 2, student: 4, pending: 5, topText: "Amy 2" });
});

const presence = (over: Partial<Presence>): Presence => ({
  role: "student", name: "", userId: null, firstJoinedAt: null, lastLeftAt: null, joinOffsetMinutes: null, totalPresentMinutes: 0, joinCount: 0, ...over,
});
const withPresences = (r: NoShowReport, teacher: Presence | null, students: Presence[]) => ({ ...r, teacherPresence: teacher, studentPresences: students });

test("filters: type, status, dates, people, attendance, search", () => {
  const now = at(15);
  const late = withPresences(reportFromManual("late", { createdAt: ts(at(9)), teacherId: "t1", teacherName: "Amy", isTeacherNoShow: true }), presence({ role: "teacher", userId: "t1", firstJoinedAt: at(9, 5), joinOffsetMinutes: 5, totalPresentMinutes: 30 }), []);
  const never = withPresences(reportFromManual("never", { createdAt: ts(at(9, 0, 1)), shiftName: "Fiqh class" }), null, [presence({ userId: "s1" })]);
  const old = reportFromManual("old", { createdAt: ts(new Date(2026, 9, 1)), status: "reviewed", reviewed_by_email: "rev@test.alluwal.invalid" });
  const all = [late, never, old];
  const f = (over: Partial<Filters>, enriching = false, people = []) => filterReports(all, { ...EMPTY_FILTERS, ...over }, people, enriching).map((r) => r.id);

  assert.deepEqual(f({}), ["late", "never", "old"]);
  assert.deepEqual(f({ type: "teacher" }), ["late"]);
  assert.deepEqual(f({ type: "student" }), ["never", "old"]);
  assert.deepEqual(f({ status: "pending" }), ["late", "never"]);
  assert.deepEqual(f({ status: "reviewed" }), ["old"]);
  assert.deepEqual(f(withDateFilter(EMPTY_FILTERS, "today", now)), ["late"]);
  assert.deepEqual(f(withDateFilter(EMPTY_FILTERS, "7d", now)), ["late", "never"]);
  assert.deepEqual(f({ teacherId: "t1" }), ["late"]);
  // While enriching, an unmeasured row is not hidden by a person filter.
  assert.deepEqual(f({ teacherId: "t1" }, true), ["late", "never", "old"]);
  assert.deepEqual(f({ studentId: "s1" }), ["never"]);
  assert.deepEqual(f({ attendance: "late" }), ["late"]);
  assert.deepEqual(f({ attendance: "never_joined" }), ["never"]);
  assert.deepEqual(f({ attendance: "present" }), ["late"]);
  assert.deepEqual(f({ attendance: "present" }, true), ["late", "old"]);
  assert.deepEqual(f({ search: "fiqh" }), ["never"]);
  assert.deepEqual(f({ search: "rev@test" }), ["old"]);
  const amy = personFromDoc("t1", { first_name: "Amy", last_name: "Bee", user_type: "teacher", "e-mail": "amy@test.alluwal.invalid" });
  const zed = personFromDoc("s1", { first_name: "Zed", user_type: "student", phone_number: "5550100222" });
  assert.deepEqual(f({ search: "amy@test" }, false, [amy, zed] as never), ["late"]);
  assert.deepEqual(f({ search: "555 010 0222" }, false, [amy, zed] as never), ["never"]);
  assert.deepEqual(presenceTargets(late, { ...EMPTY_FILTERS, type: "student" }), []);
});

test("date picking, month picker and the All chip", () => {
  const picked = withPickedDate({ ...EMPTY_FILTERS, to: at(0, 0, 3) }, true, at(0, 0, 5));
  assert.equal(picked.date, "custom");
  assert.equal(picked.to?.getDate(), 5);
  const back = withPickedDate({ ...EMPTY_FILTERS, from: at(0, 0, 5) }, false, at(0, 0, 2));
  assert.equal(back.from?.getDate(), 2);
  const bounds = datePickerBounds(at(12));
  assert.equal(bounds.first.getFullYear(), 2024);
  assert.equal(Math.round((bounds.last.getTime() - at(12).getTime()) / 86400000), 30);
  const months = monthOptions(new Date(2026, 1, 15));
  assert.equal(months.length, 12);
  assert.deepEqual([months[0].getMonth(), months[2].getFullYear(), months[2].getMonth()], [1, 2025, 11]);
  assert.equal(monthEnd(new Date(2026, 11, 1)).getFullYear(), 2027);
  const weekly = withDateFilter(EMPTY_FILTERS, "7d", at(12));
  assert.equal(filtersForMonth(weekly, new Date(2026, 10, 1)).date, "all");
  assert.equal(filtersForMonth({ ...weekly, date: "custom" }, new Date(2026, 10, 1)).date, "custom");
  assert.equal(filtersForMonth(weekly, null).date, "7d");
  assert.equal(sameMonth(new Date(2026, 1, 1), new Date(2026, 1, 9)), true);
  assert.equal(sameMonth(null, null), true);
  const busy: Filters = { ...EMPTY_FILTERS, search: "x", type: "teacher", attendance: "late", teacherId: "t" };
  assert.equal(hasAnyFilters(busy), true);
  assert.equal(hasAdvancedFilters(busy), true);
  assert.deepEqual(clearedFilters(busy), { ...EMPTY_FILTERS, search: "x" });
  assert.equal(hasAdvancedFilters({ ...EMPTY_FILTERS, date: "7d" }), false);
});

test("people: employee mapping, dedupe/sort, search, names", () => {
  const s = personFromDoc("stu1", { first_name: "zed", user_type: "student", email: "ignored@test.alluwal.invalid" });
  assert.equal(s.email, "");
  assert.equal(s.kioskCode, "stu1");
  assert.equal(s.studentCode, "stu1");
  assert.equal(personFromDoc("x", { user_type: "student", student_code: " AB1 " }).studentCode, "AB1");
  assert.equal(personName({ ...s, firstName: "", email: "e@test.alluwal.invalid" }), "e@test.alluwal.invalid");
  assert.equal(personCode(s), "stu1");
  const amy = personFromDoc("a", { first_name: "Amy", user_type: "teacher" });
  const sorted = dedupeAndSortPeople([[s, amy], [amy]]);
  assert.deepEqual(sorted.map((p) => p.id), ["a", "stu1"]);
  assert.equal(personMatches(s, "stu1"), true);
});

test("card text: dates, schedule, presence details", () => {
  assert.equal(cardDateText(at(15, 4)), "Dec 6, 2026 · 3:04 PM");
  assert.equal(cardDateText(at(0, 9)), "Dec 6, 2026 · 12:09 AM");
  const r = { ...reportFromManual("m", {}), shiftStart: at(9), shiftEnd: at(10, 30) };
  assert.equal(scheduleText(r), "Dec 6, 2026 · 9:00 AM-10:30 AM");
  assert.equal(scheduleText({ ...r, shiftEnd: null }), "Dec 6, 2026 · 9:00 AM");
  assert.equal(scheduleText({ ...r, shiftStart: null }), "");
  assert.equal(joinOffsetText(t, 0), "On time");
  assert.equal(joinOffsetText(t, -3), "3 min early");
  assert.equal(joinOffsetText(t, null), "");
  assert.equal(presenceDetail(t, presence({})), "No join recorded · Present 0 min");
  assert.equal(presenceDetail(t, presence({ firstJoinedAt: at(9, 5), joinOffsetMinutes: 5, totalPresentMinutes: 25 })), "Joined 9:05 AM · 5 min late · Present 25 min");
});

test("review labels, reviewer and the copied summary", () => {
  const r: NoShowReport = {
    ...withPresences(reportFromManual("m", { shiftName: "Quran", isTeacherNoShow: true, isStudentNoShow: true, minutesSinceStart: 6 }), presence({ role: "teacher", name: "Amy" }), [presence({ name: "", userId: "s1" }), presence({ name: "Yan", userId: "s2" })]),
    status: "reviewed",
    reviewedByEmail: "rev@test.alluwal.invalid",
    reviewActions: ["false_alarm", "gone_key", "x"],
    reviewActionLabels: ["Fausse alerte", "Old label"],
    reviewNote: "Checked",
  };
  assert.deepEqual(reviewActionLabels(t, r), ["False alarm/no action needed", "Old label", "x"]);
  assert.deepEqual(reviewActionLabels(t, { ...r, reviewActions: [] }), ["Fausse alerte", "Old label"]);
  assert.equal(reviewerLabel(r), "rev@test.alluwal.invalid");
  assert.equal(reviewerLabel({ ...r, reviewedByEmail: null, reviewedBy: " u1 " }), "u1");
  assert.equal(
    summaryText(t, r, null),
    [
      "Class: Quran",
      "Alert: Teacher no-show, Student no-show",
      "Detected: Flagged after 6 min",
      "Teacher: Amy - No join recorded · Present 0 min",
      "Student: Student - No join recorded · Present 0 min",
      "Student: Yan - No join recorded · Present 0 min",
      "Status: Reviewed",
      "Reviewed by rev@test.alluwal.invalid",
      "Actions: False alarm/no action needed, Old label, x",
      "Note: Checked",
    ].join("\n"),
  );
  assert.equal(summaryText(t, r, "s2").includes("Student: Student"), false);
  assert.equal(studentPresencesForDisplay(r, "s2").length, 1);
});

test("review dialog draft and the Firestore update", () => {
  assert.equal(canSubmitReview(new Set(), "  "), false);
  assert.equal(canSubmitReview(new Set(), "x"), true);
  assert.equal(canSubmitReview(new Set(["false_alarm"]), ""), true);
  const draft = reviewDraft(t, new Set(["false_alarm", "contacted_teacher"]), "  done ");
  assert.deepEqual(draft, { actionKeys: ["contacted_teacher", "false_alarm"], actionLabels: ["Contacted teacher", "False alarm/no action needed"], note: "done" });
  const sentinels = { serverTimestamp: () => "SERVER_TS", deleteField: () => "DELETE" };
  assert.deepEqual(markReviewedUpdate("u1", { name: "Admin", email: "a@test.alluwal.invalid" }, draft, sentinels), {
    status: "reviewed",
    reviewed_at: "SERVER_TS",
    review_actions: ["contacted_teacher", "false_alarm"],
    review_action_labels: ["Contacted teacher", "False alarm/no action needed"],
    reviewed_by: "u1",
    reviewed_by_name: "Admin",
    reviewed_by_email: "a@test.alluwal.invalid",
    review_note: "done",
  });
  const bare = markReviewedUpdate(null, { name: null, email: null }, { actionKeys: [" "], actionLabels: [], note: "" }, sentinels);
  assert.deepEqual(bare, { status: "reviewed", reviewed_at: "SERVER_TS", review_actions: [], review_action_labels: [], review_note: "DELETE" });
});

test("reviewer identity prefers the users doc", () => {
  const user = { uid: "u1", email: "auth@test.alluwal.invalid", displayName: "Auth Name" };
  assert.deepEqual(reviewerIdentity(user, null), { name: "Auth Name", email: "auth@test.alluwal.invalid" });
  assert.deepEqual(reviewerIdentity(user, { first_name: "Amy", last_name: "Bee", personal_email: "p@test.alluwal.invalid" }), { name: "Amy Bee", email: "p@test.alluwal.invalid" });
  assert.deepEqual(reviewerIdentity(user, { display_name: "Shown", email: "d@test.alluwal.invalid" }), { name: "Shown", email: "d@test.alluwal.invalid" });
  assert.deepEqual(reviewerIdentity({ uid: "u2", email: null, displayName: null }, {}), { name: "u2", email: null });
});

test("overview parsing, review verdicts and platform drops", () => {
  const teachers = overviewFrom({
    teachers: [
      {
        uid: "t1",
        name: "Amy",
        classes: 4,
        counted: { drops: 3, secondsLost: 125, neverReturned: 1 },
        by_cause: { platform: { drops: 2 }, simultaneous: { drops: "1" } },
        occasions: [
          { shiftId: "sh1", className: "Quran", students: ["Zed", ""], startedAt: 0, endedAt: "1000", spells: [{ from: 5, seconds: 40, studentsWaiting: ["Zed"] }, { returned: false, cause: "platform", roomWasEmpty: true }], review: { status: "Reviewed", reviewed_by_name: "Admin", review_actions: ["false_alarm"], review_note: " " } },
          { shiftId: "sh2", review: { status: "pending" } },
        ],
      },
      { uid: "t2", counted: { drops: 0 } },
      "junk",
    ],
  });
  assert.equal(teachers.length, 2);
  const [amy] = teachers;
  assert.equal(amy.platformDrops, 3);
  assert.equal(amy.occasions[0].startedAt, null);
  assert.equal(amy.occasions[0].endedAt?.getTime(), 1000);
  assert.deepEqual(amy.occasions[0].students, ["Zed"]);
  assert.equal(amy.occasions[0].review?.note, null);
  assert.equal(amy.occasions[1].review, null);
  assert.equal(amy.occasions[0].spells[1].returned, false);
  assert.deepEqual(overviewFrom(null), []);
  assert.deepEqual(overviewFrom({ teachers: "x" }), []);
  assert.equal(dropReviewFrom({ status: "reviewed", reviewed_by_email: "e@test.alluwal.invalid" })?.reviewedByEmail, "e@test.alluwal.invalid");
});

test("overview filters, counts, search and scoreboard", () => {
  const mk = (uid: string, name: string | null, drops: number, never: number, occ: object[]) => ({ uid, name, counted: { drops, secondsLost: 60 * drops, neverReturned: never }, occasions: occ });
  const teachers = overviewFrom({
    teachers: [
      mk("a", "Amy", 3, 1, [{ className: "Quran", students: ["Zed"], spells: [{ studentsWaiting: ["Zed"] }], review: { status: "reviewed" } }]),
      mk("b", null, 1, 0, [{ className: "Fiqh", review: null }]),
      mk("c", "Cy", 0, 0, []),
    ],
  });
  assert.deepEqual(filterCounts(teachers), { all: 2, neverReturned: 1, leftWaiting: 1, needsReview: 1, repeated: 1 });
  assert.deepEqual(visibleTeachers(teachers, "", "all", null).map((x) => x.uid), ["a", "b"]);
  assert.deepEqual(visibleTeachers(teachers, " ZED ", "all", null).map((x) => x.uid), ["a"]);
  assert.deepEqual(visibleTeachers(teachers, "b", "all", null).map((x) => x.uid), ["b"]); // nameless matches its uid
  assert.deepEqual(visibleTeachers(teachers, "fiq", "all", null).map((x) => x.uid), ["b"]);
  assert.deepEqual(visibleTeachers(teachers, "", "needsReview", null).map((x) => x.uid), ["b"]);
  assert.deepEqual(visibleTeachers(teachers, "", "all", "a").map((x) => x.uid), ["a"]);
  assert.deepEqual(scoreboard(visibleTeachers(teachers, "", "all", null)), { affected: 2, drops: 4, timeLost: "4m", neverReturned: 1 });
});

test("period maths, payload and labels (UTC)", () => {
  const wed = new Date(Date.UTC(2026, 11, 2, 15)); // Wednesday
  assert.equal(periodStart("weekly", 0, wed).toISOString(), "2026-11-30T00:00:00.000Z");
  assert.equal(periodStart("weekly", 1, wed).toISOString(), "2026-11-23T00:00:00.000Z");
  const sun = new Date(Date.UTC(2026, 11, 6, 23));
  assert.equal(periodStart("weekly", 0, sun).toISOString(), "2026-11-30T00:00:00.000Z");
  assert.equal(periodStart("monthly", 0, wed).toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(periodStart("monthly", 13, wed).toISOString(), "2025-11-01T00:00:00.000Z");
  assert.deepEqual(overviewPayload("weekly", periodStart("weekly", 0, wed)), { periodType: "weekly", referenceDate: "2026-11-30T12:00:00.000Z" });
  assert.equal(periodLabel("weekly", periodStart("weekly", 0, wed), "en"), "Nov 30 – Dec 6");
  assert.equal(periodLabel("monthly", periodStart("monthly", 0, wed), "en"), "December 2026");
  assert.equal(periodLabel("monthly", periodStart("monthly", 0, wed), "fr"), "décembre 2026");
});

test("occasion text, spells and the drop review", () => {
  const d = new Date(2026, 10, 30, 9, 5); // Monday
  assert.equal(occasionClock(d), "9:05 am");
  assert.equal(occasionClock(new Date(2026, 10, 30, 12, 0)), "12:00 pm");
  assert.equal(occasionWhen(d), "Mon 30 Nov, 9:05 am");
  assert.equal(occasionWhen(new Date(2026, 11, 6, 0, 1)), "Sun 6 Dec, 12:01 am");
  assert.equal(occasionSubject({ startedAt: null, className: "Quran" } as never), "Quran");
  assert.equal(spellLine(t, { from: d, seconds: 75, returned: true, cause: "individual", studentsWaiting: [], roomWasEmpty: false }), "9:05 am — back after 1m 15s");
  assert.equal(spellLine(t, { from: null, seconds: null, returned: false, cause: "platform", studentsWaiting: [], roomWasEmpty: false }), "did not get back in — our side");
  const draft = { actionKeys: ["false_alarm"], actionLabels: ["False alarm/no action needed"], note: "" };
  assert.deepEqual(reviewDropPayload("sh1", "", draft), { shiftId: "sh1", reviewerName: "", actions: ["false_alarm"], actionLabels: ["False alarm/no action needed"], note: "" });
  const local = localDropReview("", draft);
  assert.equal(dropReviewer(local), "");
  assert.equal(local.note, null);
  assert.deepEqual(dropReviewLabels({ ...local, actionLabels: [] }), ["false_alarm"]);
});
