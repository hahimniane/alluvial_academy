import test from "node:test";
import assert from "node:assert/strict";
import {
  DAILY_KEY,
  GENERAL_UNKNOWN,
  MONTHLY_KEY,
  WEEKLY_KEY,
  adminNoteUpdate,
  answerView,
  availableFormKeys,
  decisionNotificationPayload,
  deliveryFromResult,
  durationLabel,
  fallbackFieldLabel,
  filterSubmissions,
  formCardGroups,
  formKeysLabel,
  initialMonth,
  monthOptions,
  notificationAttemptUpdate,
  parsePreferences,
  popupGroups,
  publicSubmitters,
  quickStats,
  resolveFormTitle,
  resolveShiftId,
  reviewStatusUpdate,
  shiftYearMonth,
  sortTeacherIds,
  storedTitles,
  studentGroups,
  submissionsCutoverAllows,
  submitterOf,
  teacherFromUser,
  titlesToFetch,
  toSubmission,
  type SubmissionFilters,
  type TeacherInfo,
} from "../adminSubmissions.ts";

const ts = (iso: string) => ({ toMillis: () => new Date(iso).getTime() });
const noFilters = (): SubmissionFilters => ({ teacherIds: new Set(), month: null, status: null, formKeys: new Set(), search: "" });

test("cutover switch fails closed and mirrors Dart", () => {
  assert.equal(submissionsCutoverAllows(null, "a"), false);
  assert.equal(submissionsCutoverAllows({}, "a"), false);
  assert.equal(submissionsCutoverAllows({ mode: "off", adminIds: ["a"] }, "a"), false);
  assert.equal(submissionsCutoverAllows({ mode: "weird" }, "a"), false);
  assert.equal(submissionsCutoverAllows({ mode: "allowlist", adminIds: ["a"] }, "a"), true);
  assert.equal(submissionsCutoverAllows({ mode: "allowlist", adminIds: ["b"] }, "a"), false);
  assert.equal(submissionsCutoverAllows({ mode: "allowlist", parentIds: ["a"] }, "a"), false);
  assert.equal(submissionsCutoverAllows({ mode: " ALL " }, "a"), true);
  assert.equal(submissionsCutoverAllows({ mode: "all" }, ""), false);
});

test("submission fields: form keys, month fallback, status default, shift id", () => {
  const daily = toSubmission("1", { userId: "t1", formId: "f1", formType: "Daily", submittedAt: ts("2026-11-03T10:00:00") });
  assert.equal(daily.formKey, DAILY_KEY);
  assert.equal(daily.yearMonth, "2026-11");
  assert.equal(daily.status, "completed");
  assert.equal(toSubmission("2", { formId: "f", formType: "weekly" }).formKey, WEEKLY_KEY);
  assert.equal(toSubmission("3", { formId: "f", formType: "monthly" }).formKey, MONTHLY_KEY);
  assert.equal(toSubmission("4", { formId: "f9", formType: "onDemand" }).formKey, "f9");
  assert.equal(toSubmission("5", { formType: "daily" }).formKey, null);
  assert.equal(toSubmission("6", { yearMonth: "2026-01", submittedAt: ts("2026-03-01T00:00:00") }).yearMonth, "2026-01");
  assert.equal(toSubmission("7", { status: "Pending" }).status, "pending");
  assert.equal(resolveShiftId({ shiftId: "N/A" }), "");
  assert.equal(resolveShiftId({ shift_id: " s1 " }), "s1");
  assert.equal(resolveShiftId({ linked_shift_id: "s2" }), "s2");
});

test("titles: stored first, Untitled Form ignored, lookup order", () => {
  const subs = [
    toSubmission("a", { formId: "f1", formTitle: "Leave request" }),
    toSubmission("b", { formId: "f2", formTitle: "Untitled Form", templateId: "t2" }),
    toSubmission("c", { formId: "f3" }),
  ];
  assert.deepEqual(storedTitles(subs), { f1: "Leave request" });
  assert.deepEqual(titlesToFetch(subs, {}), { f2: "t2", f3: "f3" });
  assert.deepEqual(titlesToFetch(subs, { f3: "Known" }), { f2: "t2" });
  assert.equal(resolveFormTitle({ name: "Tpl" }, { title: "Legacy" }), "Tpl");
  assert.equal(resolveFormTitle({ name: "" }, { formTitle: "Legacy" }), "Legacy");
  assert.equal(resolveFormTitle(null, null), null);
});

test("teacher names and public-link senders", () => {
  assert.equal(teacherFromUser("u", { displayName: "D N", first_name: "A" }).name, "D N");
  assert.equal(teacherFromUser("u", { first_name: "Ann", last_name: "Lee" }).name, "Ann Lee");
  assert.equal(teacherFromUser("u", { email: "ann.lee@example.com" }).name, "ann.lee");
  assert.equal(teacherFromUser("u", {}).name, "Unknown");
  assert.equal(teacherFromUser("u", { mobilePhone: "555" }).phone, "555");
  const subs = [toSubmission("p", { userId: "anon1", public_submission: true, submitter_name: " Guest A ", submitter_phone: "123" })];
  assert.deepEqual(publicSubmitters(subs, {}).anon1, { uid: "anon1", name: "Guest A", email: "", phone: "123", photoURL: null, public: true });
  assert.deepEqual(publicSubmitters(subs, { anon1: teacherFromUser("anon1", {}) }), {});
});

test("filters: teacher, month, status, review status, form key, search", () => {
  const teachers: Record<string, TeacherInfo> = { t1: teacherFromUser("t1", { first_name: "Amina", last_name: "Bah" }), t2: teacherFromUser("t2", { first_name: "Omar" }) };
  const subs = [
    toSubmission("a", { userId: "t1", formId: "f1", formType: "daily", yearMonth: "2026-11", status: "completed", reviewStatus: "Accepted" }),
    toSubmission("b", { userId: "t2", formId: "f2", formType: "onDemand", yearMonth: "2026-11", status: "pending" }),
    toSubmission("c", { userId: "t2", formId: "f2", formType: "onDemand", yearMonth: "2026-10", reviewStatus: "neutral" }),
  ];
  const titles = { f2: "Leave request" };
  const run = (patch: Partial<SubmissionFilters>) => filterSubmissions(subs, { ...noFilters(), ...patch }, teachers, titles).map((s) => s.id);
  assert.deepEqual(run({}), ["a", "b", "c"]);
  assert.deepEqual(run({ teacherIds: new Set(["t2"]) }), ["b", "c"]);
  assert.deepEqual(run({ month: "2026-11" }), ["a", "b"]);
  assert.deepEqual(run({ status: "pending" }), ["b"]);
  assert.deepEqual(run({ status: "completed" }), ["a", "c"]);
  assert.deepEqual(run({ status: "review:accepted" }), ["a"]);
  assert.deepEqual(run({ status: "review:" }), ["b", "c"]);
  assert.deepEqual(run({ formKeys: new Set([DAILY_KEY]) }), ["a"]);
  assert.deepEqual(run({ search: "amina" }), ["a"]);
  assert.deepEqual(run({ search: "leave" }), ["b", "c"]);
  assert.deepEqual(run({ search: "c" }).includes("c"), true, "document id is searchable");
  assert.deepEqual(availableFormKeys(subs, { ...noFilters(), formKeys: new Set([DAILY_KEY]) }, teachers, titles), [DAILY_KEY, "f2"]);
  assert.deepEqual(availableFormKeys(subs, { ...noFilters(), month: "2026-10" }, teachers, titles), ["f2"]);
  assert.deepEqual(quickStats(subs), { total: 3, teachers: 2, completed: 2, pending: 1 });
});

test("form chip label and teacher order", () => {
  const titles = { f1: "Zeta", f2: "alpha" };
  assert.equal(formKeysLabel([], titles, "All forms"), "All forms");
  assert.equal(formKeysLabel(["f1", DAILY_KEY], titles, "All forms"), "Daily Class Report, Zeta");
  assert.equal(formKeysLabel(["f1", "f2", WEEKLY_KEY], titles, "All forms"), "Weekly Report, alpha +1");
  const teachers = { a: teacherFromUser("a", { first_name: "bob" }), b: teacherFromUser("b", { first_name: "Alice" }), c: teacherFromUser("c", { first_name: "Carl" }) };
  assert.deepEqual(sortTeacherIds(["a", "b", "c"], new Set(["c"]), teachers), ["c", "b", "a"]);
});

test("months: options, stepping, opening view", () => {
  const now = new Date(2026, 11, 6);
  const options = monthOptions(["2023-05"], now);
  assert.equal(options[0], "2026-12");
  assert.equal(options.length, 25);
  assert.equal(options.at(-1), "2023-05");
  assert.equal(shiftYearMonth("2026-01", -1), "2025-12");
  assert.equal(shiftYearMonth("2026-12", 1), "2027-01");
  assert.equal(initialMonth({ month: "2026-10", showAllByDefault: true, now }), "2026-10");
  assert.equal(initialMonth({ month: null, showAllByDefault: true, now }), null);
  assert.equal(initialMonth({ month: "bad", showAllByDefault: false, now }), "2026-12");
  assert.deepEqual(parsePreferences({ favoriteTeacherIds: ["x"], defaultShowAllMonths: true }), { favoriteTeacherIds: ["x"], defaultViewMode: "by_teacher", defaultShowAllMonths: true });
});

test("teacher popup groups and daily reports by student", () => {
  const subs = [
    toSubmission("1", { formId: "f1", formTitle: "Daily Class Report", templateId: "daily_class_report", shiftId: "s1" }),
    toSubmission("2", { formId: "f2", form_title: "Leave" }),
    toSubmission("3", { formId: "f1", formTitle: "Daily Class Report", shift_id: "s2" }),
    toSubmission("4", { formId: "f3" }),
    toSubmission("5", { formId: "f1", formTitle: "Daily Class Report" }),
  ];
  const groups = popupGroups(subs, { f3: "Looked up" });
  assert.deepEqual(groups.map((g) => [g.title, g.isDailyReport, g.submissions.length]), [
    ["Daily Class Report", true, 3],
    ["Leave", false, 1],
    ["Looked up", false, 1],
  ]);
  const byStudent = studentGroups(groups[0].submissions, { s1: ["Zed", "Amy"], s2: ["Bea"] });
  assert.deepEqual(byStudent.map((g) => [g.student, g.submissions.map((s) => s.id)]), [
    ["Bea", ["3"]],
    ["Zed", ["1"]],
    [GENERAL_UNKNOWN, ["5"]],
  ]);
  const cards = formCardGroups(
    [toSubmission("a", { formId: "x", formType: "weekly", status: "completed" }), toSubmission("b", { formId: "y", formType: "onDemand", status: "pending" })],
    { y: "Leave" },
  );
  assert.deepEqual(cards.map((c) => [c.title, c.submissions.length, c.completed]), [
    ["Leave", 1, 0],
    ["Weekly report", 1, 1],
  ]);
});

test("answer display and labels", () => {
  assert.deepEqual(answerView(null), { kind: "empty" });
  assert.deepEqual(answerView(""), { kind: "empty" });
  assert.deepEqual(answerView(true), { kind: "bool", value: true });
  assert.deepEqual(answerView(3), { kind: "number", text: "3" });
  assert.deepEqual(answerView(["a", "b"]), { kind: "list", items: ["a", "b"] });
  assert.deepEqual(answerView({ fileName: "photo.jpg", downloadURL: "https://x.test/p.jpg", size: 3 }), { kind: "file", files: [{ name: "photo.jpg", url: "https://x.test/p.jpg" }] });
  assert.equal(answerView({ a: 1 }).kind, "other");
  assert.deepEqual(fallbackFieldLabel("12"), { kind: "number", number: "12" });
  assert.deepEqual(fallbackFieldLabel("lesson_completed"), { kind: "text", text: "Lesson Completed" });
  assert.equal(durationLabel(0, 90 * 60000), "1 hour 30 min");
  assert.equal(durationLabel(0, 120 * 60000), "2 hours");
  assert.equal(durationLabel(0, 45 * 60000), "45 min");
});

test("review writes match FormReviewService", () => {
  const DEL = Symbol("delete");
  assert.deepEqual(reviewStatusUpdate("accepted", "admin", "NOW", DEL), {
    reviewStatus: "accepted",
    reviewedAt: "NOW",
    reviewedBy: "admin",
    reviewNotifiedAt: DEL,
    reviewNotifiedBy: DEL,
    reviewNotifiedStatus: DEL,
  });
  assert.deepEqual(reviewStatusUpdate("", "admin", "NOW", DEL), {
    reviewStatus: DEL,
    reviewedAt: DEL,
    reviewedBy: DEL,
    reviewNotifiedAt: DEL,
    reviewNotifiedBy: DEL,
    reviewNotifiedStatus: DEL,
  });
  assert.deepEqual(adminNoteUpdate("  done  ", "admin", "NOW", DEL), { adminNote: "done", adminNoteAt: "NOW", adminNoteBy: "admin" });
  assert.deepEqual(adminNoteUpdate("   ", "admin", "NOW", DEL), { adminNote: DEL, adminNoteAt: DEL, adminNoteBy: DEL });
  assert.equal(submitterOf({ teacher_id: "t9" }), "t9");
  assert.equal(submitterOf({ userId: "u1", teacherId: "t9" }), "u1");
});

test("decision notification payload and delivery", () => {
  const base = { responseId: "r1", status: "accepted" as const, adminId: "admin", title: "T", body: "B" };
  assert.equal(decisionNotificationPayload({ ...base, data: {} }), null);
  assert.equal(decisionNotificationPayload({ ...base, data: { userId: "t1", public_submission: true } }), null);
  assert.equal(decisionNotificationPayload({ ...base, adminId: null, data: { userId: "t1" } }), null);
  assert.deepEqual(decisionNotificationPayload({ ...base, data: { userId: "t1", templateId: "tpl", yearMonth: "2026-12" } }), {
    recipientType: "selected",
    recipientIds: ["t1"],
    notificationTitle: "T",
    notificationBody: "B",
    notificationData: { type: "form_decision", formResponseId: "r1", formId: "tpl", reviewStatus: "accepted", yearMonth: "2026-12" },
    sendEmail: false,
    adminId: "admin",
  });
  assert.equal(deliveryFromResult({ results: { fcmSuccess: 2 } }), "pushed");
  assert.equal(deliveryFromResult({ results: { fcmSuccess: 0 } }), "visibleOnly");
  assert.equal(deliveryFromResult(null), "visibleOnly");
  assert.deepEqual(notificationAttemptUpdate("rejected", false, "admin", "NOW"), { reviewNotificationAttemptedAt: "NOW", reviewNotifiedStatus: "rejected" });
  assert.deepEqual(notificationAttemptUpdate("accepted", true, "admin", "NOW"), {
    reviewNotificationAttemptedAt: "NOW",
    reviewNotifiedStatus: "accepted",
    reviewNotifiedAt: "NOW",
    reviewNotifiedBy: "admin",
  });
});
