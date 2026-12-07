/**
 * Admin Classes page logic. Mirrors lib/features/zoom/screens/zoom_screen.dart
 * (window, filters, sort, sections, card, presence), TeachingShift.fromFirestore
 * (which classes Flutter drops) and ClassRosterContactParser. Made-up data only.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_FILTERS,
  activeFilterCount,
  buildClassesView,
  cardState,
  cardTimeLine,
  classesFromDocs,
  contactDisplayName,
  contactPhone,
  contactStudentId,
  displayName,
  formatTimeUntil,
  guardianIds,
  guestJoinLink,
  hasSearchOrFilters,
  hubControllerLane,
  matchesDateRange,
  matchesSubject,
  matchesTeacher,
  parseClassShift,
  participantPreview,
  participantRoleKind,
  participantRoleLabel,
  presenceErrorText,
  readPresenceAnswer,
  sectionsOf,
  sortParents,
  studentNamesLine,
  type ClassFilters,
  type ClassShift,
} from "../adminClasses.ts";

const MIN = 60_000;
const ts = (d: Date) => ({ seconds: Math.floor(d.getTime() / 1000), nanoseconds: (d.getTime() % 1000) * 1_000_000 });

function doc(id: string, start: Date, minutes: number, extra: Record<string, unknown> = {}) {
  return {
    id,
    data: {
      teacher_id: "t-1",
      teacher_name: "Teacher One",
      student_ids: ["s-1"],
      student_names: ["Student A"],
      shift_start: ts(start),
      shift_end: ts(new Date(start.getTime() + minutes * MIN)),
      created_at: ts(new Date(2026, 0, 1)),
      subject: "quranStudies",
      ...extra,
    } as Record<string, unknown>,
  };
}

const NOW = new Date(2026, 4, 13, 10, 0); // a Wednesday, 10:00 local
const at = (h: number, m = 0, dayOffset = 0) => new Date(2026, 4, 13 + dayOffset, h, m);
const roles = { teacher: "Teacher", student: "Student", admin: "Administrator" };

test("fromFirestore: bad values drop the class, as Flutter's parse throws", () => {
  const ok = doc("a", at(9), 60);
  assert.ok(parseClassShift(ok.id, ok.data));
  for (const bad of [
    { shift_start: "2026-05-13" },
    { created_at: null },
    { teacher_id: 7 },
    { student_ids: ["s", 3] },
    { hourly_rate: "15" },
    { worked_minutes: 12.5 },
    { last_modified: "yesterday" },
    { is_published: "yes" },
    { enhanced_recurrence: { excludedWeekdays: [9] } },
    { enhanced_recurrence: { weekdayTimeSlots: [{ weekday: 1, start_hour: "9" }] } },
    { id: 12 },
  ]) {
    const d = doc("b", at(9), 60, bad);
    assert.equal(parseClassShift(d.id, d.data), null, JSON.stringify(bad));
  }
  // An integral worked_minutes reads (a whole number is an int on the web).
  assert.ok(parseClassShift("c", doc("c", at(9), 60, { worked_minutes: 45 }).data));
});

test("fromFirestore: provider, category, subject and id", () => {
  const s = parseClassShift("doc-1", doc("doc-1", at(9), 60, { video_provider: " LiveKit ", id: "data-id" }).data)!;
  assert.equal(s.videoProvider, "livekit");
  assert.equal(s.id, "data-id");
  assert.equal(parseClassShift("x", doc("x", at(9), 60, { video_provider: "teams" }).data)!.videoProvider, "zoom");
  assert.equal(parseClassShift("x", doc("x", at(9), 60, { student_ids: [] }).data)!.videoProvider, "realtimekit");
  const leader = parseClassShift("x", doc("x", at(9), 60, { shift_category: "leadership", subject: undefined }).data)!;
  assert.equal(leader.category, "leadership");
  assert.equal(leader.subject, "other");
  assert.equal(parseClassShift("x", doc("x", at(9), 60, { shift_category: "nonsense" }).data)!.category, "teaching");
});

test("only teaching classes are listed", () => {
  const all = classesFromDocs([doc("a", at(9), 60), doc("b", at(9), 60, { shift_category: "meeting" })]);
  assert.deepEqual(all.map((s) => s.id), ["a"]);
});

test("window, default Active filter, joinable first then soonest", () => {
  const all = classesFromDocs([
    doc("ended", at(8), 30), // ended at 8:30
    doc("now", at(9, 30), 60), // running
    doc("soon", at(10, 5), 30), // joinable (opens 9:55)
    doc("later", at(13), 30),
    doc("tomorrow", at(9, 0, 1), 30),
    doc("nostudents", at(9, 45), 60, { student_ids: [], student_names: [] }), // running, no video
  ]);
  const active = buildClassesView(all, NO_FILTERS, NOW);
  assert.equal(active.windowCount, 5);
  assert.deepEqual(active.classes.map((s) => s.id), ["now", "nostudents"]);
  const every = buildClassesView(all, { ...NO_FILTERS, time: "all" }, NOW);
  assert.deepEqual(every.classes.map((s) => s.id), ["now", "soon", "nostudents", "later", "tomorrow"]);
  assert.deepEqual(every.autoRefreshIds, ["now", "soon"]);
  assert.deepEqual(every.sections.map((s) => [s.key, s.classes.length]), [["today", 4], ["tomorrow", 1]]);
  // "Past" can never show anything: the window already dropped ended classes.
  assert.equal(buildClassesView(all, { ...NO_FILTERS, time: "past" }, NOW).classes.length, 0);
  assert.deepEqual(buildClassesView(all, { ...NO_FILTERS, time: "upcoming" }, NOW).classes.map((s) => s.id), ["soon", "later", "tomorrow"]);
  assert.deepEqual(buildClassesView(all, { ...NO_FILTERS, time: "joinable" }, NOW).classes.map((s) => s.id), ["now", "soon"]);
});

test("sections: a class that began yesterday and is still on sits in This Week", () => {
  const all = classesFromDocs([doc("overnight", at(23, 0, -1), 12 * 60), doc("next", at(9, 0, 6), 30), doc("far", at(9, 0, 7), 30)]);
  assert.deepEqual(sectionsOf(all, NOW).map((s) => [s.key, s.classes.map((c) => c.id)]), [["thisWeek", ["overnight", "next"]], ["upcoming", ["far"]]]);
});

test("search covers name, teacher, students, subject and id", () => {
  const all = classesFromDocs([doc("abc123", at(9, 30), 60, { subject_display_name: "Tajwid", custom_name: "Morning group" })]);
  const f = (search: string): ClassFilters => ({ ...NO_FILTERS, time: "all", search });
  for (const q of ["morning", "TEACHER one", "student a", "tajwid", "ABC1"]) assert.equal(buildClassesView(all, f(q), NOW).classes.length, 1, q);
  assert.equal(buildClassesView(all, f("nobody"), NOW).classes.length, 0);
});

test("teacher, subject and date range filters", () => {
  const s = classesFromDocs([doc("a", at(9, 30), 60, { teacher_id: "T-9", teacher_name: "Tess Teacherly", subject_display_name: "  " })])[0];
  assert.ok(matchesTeacher(s, { id: "t-9", email: "", firstName: "x", lastName: "y" }));
  assert.ok(matchesTeacher(s, { id: "zz", email: "", firstName: "tess", lastName: "teacherly" }));
  assert.ok(!matchesTeacher(s, { id: "zz", email: "zz", firstName: "Teacherly", lastName: "Tess" }));
  // A blank (but not empty) cached subject name is what Flutter compares, so nothing matches.
  assert.ok(!matchesSubject(s, "quran"));
  const [plain] = classesFromDocs([doc("b", at(9, 30), 60)]);
  assert.ok(matchesSubject(plain, "quran"));
  assert.ok(matchesSubject(plain, " "));
  assert.ok(matchesDateRange(s, { start: at(0), end: at(0) }));
  assert.ok(!matchesDateRange(s, { start: at(0, 0, 1), end: at(0, 0, 2) }));
});

test("filter count and the Clear button", () => {
  assert.equal(activeFilterCount(NO_FILTERS), 0);
  assert.equal(hasSearchOrFilters({ ...NO_FILTERS, search: " x " }), true);
  assert.equal(activeFilterCount({ ...NO_FILTERS, time: "all", subject: " ", teacher: { id: "a", email: "", firstName: "", lastName: "" } }), 2);
});

test("card: button label, tone and enabled state", () => {
  const [running, before, noVideo, ended] = classesFromDocs([
    doc("1", at(9, 30), 60),
    doc("2", at(12), 30),
    doc("3", at(9, 30), 60, { student_ids: [] }),
    doc("4", at(9, 0), 52),
  ]).sort((a, b) => Number(a.id) - Number(b.id));
  assert.deepEqual([cardState(running, NOW).button, cardState(running, NOW).tone, cardState(running, NOW).buttonEnabled], ["join", "join", true]);
  const b = cardState(before, NOW);
  assert.deepEqual([b.button, b.untilJoin, b.buttonEnabled], ["joinIn", 110 * MIN, false]);
  assert.deepEqual([cardState(noVideo, NOW).button, cardState(noVideo, NOW).tone, cardState(noVideo, NOW).buttonEnabled], ["notReady", "notReady", true]);
  // Ended 9:52 → join window closed at 10:02, so still joinable at 10:00.
  assert.equal(cardState(ended, NOW).button, "join");
  assert.equal(cardState(ended, new Date(NOW.getTime() + 3 * MIN)).button, "ended");
});

test("time until the join window, and the card's time line", () => {
  assert.equal(formatTimeUntil(45 * MIN), "45m");
  assert.equal(formatTimeUntil(120 * MIN), "2h");
  assert.equal(formatTimeUntil(125 * MIN), "2h 5m");
  assert.equal(formatTimeUntil(24 * 60 * MIN), "1 day");
  assert.equal(formatTimeUntil(50 * 60 * MIN), "2 days 2h");
  const [s] = classesFromDocs([doc("a", at(9, 5), 55)]);
  assert.equal(cardTimeLine(s, NOW, false), "Today 9:05 AM - 10:00 AM");
  assert.equal(cardTimeLine(s, NOW, true), "Today 09:05 - 10:00");
  const [t] = classesFromDocs([doc("b", at(13, 0, 1), 30)]);
  assert.equal(cardTimeLine(t, NOW, false), "Tomorrow 1:00 PM - 1:30 PM");
  // Flutter's "tomorrow" is day + 1 in the same month: the 1st after the 31st is a date.
  const endOfMonth = new Date(2026, 4, 31, 12);
  const [u] = classesFromDocs([doc("c", new Date(2026, 5, 1, 12), 30)]);
  assert.equal(cardTimeLine(u, endOfMonth, false), "Jun 1 12:00 PM - 12:30 PM");
});

test("student names line and display name", () => {
  assert.equal(studentNamesLine([]), "No students");
  assert.equal(studentNamesLine(["A", "B"]), "A, B");
  assert.equal(studentNamesLine(["A", "B", "C", "D"]), "A, B +2");
  const [s] = classesFromDocs([doc("a", at(9), 60, { student_names: ["A", "B", "C", "D"], subject: "fiqh" })]);
  assert.equal(displayName(s), "Teacher One - Fiqh - A, B +2 more");
});

test("hub controller lane matches the Dart hash", () => {
  // Values computed with zoomHubControllerLane in Dart.
  assert.equal(hubControllerLane(""), 1);
  assert.equal(hubControllerLane("a"), 2);
  assert.equal(hubControllerLane("ab"), 2);
  assert.equal(hubControllerLane("teacher-123"), 2);
  assert.equal(hubControllerLane("Zx9QpL0mN7"), 1);
  // Overflows 32 bits, as Dart's toSigned(32) does.
  assert.equal(hubControllerLane("ÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿÿ"), 1);
});

test("guest link is the Flutter page with only guestShift", () => {
  assert.equal(guestJoinLink("https://example.org/app/#/dashboard", "abc"), "https://example.org/app/?guestShift=abc#");
  assert.equal(guestJoinLink("https://example.org/app/?x=1#/a", "a b"), "https://example.org/app/?guestShift=a+b#");
});

test("presence answer and errors", () => {
  assert.deepEqual(readPresenceAnswer({ success: true, participantCount: 2, participants: [{ identity: "u1", name: "Ali", role: "teacher" }], inJoinWindow: true }), {
    state: "ready",
    count: 2,
    participants: [{ identity: "u1", name: "Ali", role: "teacher" }],
    inJoinWindow: true,
  });
  // No count: the list's length. No inJoinWindow: false (the row then says "Available when joinable").
  const p = readPresenceAnswer({ success: true, participants: [{ identity: "x" }, "junk"] });
  assert.deepEqual(p, { state: "ready", count: 1, participants: [{ identity: "x", name: "", role: null }], inJoinWindow: false });
  assert.deepEqual(readPresenceAnswer({ success: false, error: "nope" }), { state: "error", message: "nope" });
  assert.deepEqual(readPresenceAnswer({ success: true, error: "x" }), { state: "error", message: "x" });
  assert.deepEqual(readPresenceAnswer({ success: true, participantCount: "2" }), { state: "error", message: "Failed to fetch participants" });
  assert.equal(presenceErrorText({ code: "functions/permission-denied", message: "Not allowed" }), "permission-denied: Not allowed");
  assert.equal(presenceErrorText({ code: "functions/internal", message: " " }), "internal: Failed to fetch participants");
  assert.equal(presenceErrorText(new Error("boom")), "Failed to fetch participants");
});

test("participant roles and preview", () => {
  assert.equal(participantRoleKind("Class_Teacher"), "teacher");
  assert.equal(participantRoleKind("participant"), null);
  assert.equal(participantRoleKind("super_admin"), "admin");
  assert.equal(participantRoleKind("guest"), "guest");
  assert.equal(participantRoleLabel(" guest ", roles), "guest");
  const preview = participantPreview(
    {
      count: 5,
      participants: [
        { identity: "u1", name: "Ali", role: "teacher" },
        { identity: "u2", name: " ", role: "student" },
        { identity: "u3", name: "Guest", role: null },
        { identity: "u4", name: "Late", role: "student" },
      ],
    },
    roles,
    "No one has joined yet",
  );
  assert.equal(preview, "Teacher: Ali, Student: u2, Guest +2");
  assert.equal(participantPreview({ count: 0, participants: [] }, roles, "No one has joined yet"), "No one has joined yet");
});

test("roster parsing", () => {
  assert.equal(contactDisplayName({ first_name: " Awa ", lastName: "Testkid" }, "id"), "Awa Testkid");
  assert.equal(contactDisplayName({ display_name: "Shown" }, "id"), "Shown");
  assert.equal(contactDisplayName({}, "fallback"), "fallback");
  assert.equal(contactStudentId({ student_code: "", studentId: "S-9" }, "acc"), "S-9");
  assert.equal(contactStudentId({}, "acc"), "acc");
  assert.deepEqual(guardianIds({ guardian_ids: ["p1", " p2 ", ""], parentId: "p1", guardian_id: "p3" }), ["p1", "p2", "p3"]);
  assert.equal(contactPhone({ phone_number: " ", mobile: "+1 555" }), "+1 555");
  assert.equal(contactPhone({}), null);
  assert.deepEqual(
    sortParents([
      { id: "b", name: "bob", phone: null },
      { id: "a", name: "Ann", phone: null },
    ]).map((p) => p.id),
    ["a", "b"],
  );
});

test("classes keep Dart's order for the same start time", () => {
  // Forty classes (over Dart's insertion-sort limit) exercise its quicksort branch.
  const docs = Array.from({ length: 40 }, (_, i) => doc(`id-${String(i).padStart(2, "0")}`, at(i % 2 === 0 ? 11 : 12), 30));
  const ordered: ClassShift[] = classesFromDocs(docs);
  assert.equal(ordered.length, 40);
  assert.ok(ordered.every((s, i) => i === 0 || ordered[i - 1].start.getTime() <= s.start.getTime()));
});
