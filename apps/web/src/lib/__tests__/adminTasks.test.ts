import test from "node:test";
import assert from "node:assert/strict";
import {
  NO_FILTERS,
  NO_RECURRENCE,
  addExcludedDate,
  addedAssignees,
  adminTasksCutoverAllows,
  allLabels,
  applyTab,
  assigneeSummary,
  assigneesAfterTakeOver,
  blankTask,
  canOffer,
  canTake,
  canWithdraw,
  contentTypeOf,
  criticalChanges,
  dartIsoString,
  detailNameOf,
  fileAllowed,
  filterTasks,
  formatDate,
  formatFileSize,
  generateOccurrences,
  isNoMatchApplicationTask,
  listNameOf,
  multiRowsProblem,
  blankMultiRow,
  occurrenceText,
  openedAtFor,
  parsePriority,
  parseStatus,
  parseTask,
  recurrenceDescription,
  recurrenceForEdit,
  senderName,
  serializeTask,
  switchRecurrenceKind,
  takeableBy,
  toggleInOrder,
  toggleSorted,
  tradeStateOf,
  tradeStateOfTask,
  tsFromDate,
  tsToDate,
  upcomingOccurrences,
  viewPatch,
  withStatus,
  type Converters,
  type Recurrence,
  type Task,
  type Ts,
} from "../adminTasks.ts";

const ts = (d: Date): Ts => tsFromDate(d);
const C: Converters = { ts: (t) => ({ T: t }), date: (d) => ({ D: d.toISOString() }) };

function task(p: Partial<Task> & { id: string }): Task {
  return { ...blankTask(p.id, "creator"), dueDate: ts(new Date(2026, 11, 6, 12)), ...p };
}

// ─── Parsing ───────────────────────────────────────────────────────────────

test("status and priority read the Dart enum text; bare names mean what they say", () => {
  assert.equal(parseStatus("TaskStatus.done"), "done");
  assert.equal(parseStatus("TaskStatus.inProgress"), "inProgress");
  assert.equal(parseStatus("done"), "done");
  assert.equal(parseStatus("weird"), "todo");
  assert.equal(parseStatus(undefined), "todo");
  assert.equal(parsePriority("TaskPriority.high"), "high");
  assert.equal(parsePriority("high"), "high");
  assert.equal(parsePriority(null), "medium");
});

test("parseTask: legacy single assignee, legacy recurrence, missing fields", () => {
  const t = parseTask("t1", { title: "A", assignedTo: "u1", recurrenceType: "RecurrenceType.weekly", dueDate: { seconds: 10, nanoseconds: 5 } });
  assert.deepEqual(t.assignedTo, ["u1"]);
  assert.equal(t.recurrence.type, "weekly");
  assert.deepEqual(t.recurrence.selectedWeekdays, [1, 2, 3, 4, 5]);
  assert.equal(t.recurrenceType, "weekly");
  assert.deepEqual(t.dueDate, { seconds: 10, nanoseconds: 5 });
  assert.equal(t.description, "");
  assert.deepEqual(t.labels, []);
  assert.equal(t.createdAt, null);
  const m = parseTask("t2", { recurrenceType: "RecurrenceType.monthly" });
  assert.deepEqual(m.recurrence.selectedMonthDays, [1]);
  assert.equal(m.dueDate, null);
});

test("parseTask reads the offer only when flagged and named", () => {
  assert.equal(parseTask("a", { offeredForTrade: true, offeredBy: " " }).offer, null);
  assert.equal(parseTask("a", { offeredForTrade: false, offeredBy: "u" }).offer, null);
  assert.deepEqual(parseTask("a", { offeredForTrade: true, offeredBy: "u", offeredByName: " N " }).offer, { offeredBy: "u", offeredByName: "N", offeredAt: null });
});

// ─── Serialization ─────────────────────────────────────────────────────────

test("serializeTask writes the model's fields, keeps stored timestamps exact, omits unset optionals and view tracking", () => {
  const due: Ts = { seconds: 1765000000, nanoseconds: 123456789 };
  const t = task({ id: "x", title: "T", dueDate: due, firstViewedAt: due, assigneeFirstOpenedAt: { u: due }, location: null, labels: ["a"] });
  const out = serializeTask(t, new Date(0), C);
  assert.deepEqual(out.dueDate, { T: due });
  assert.equal(out.status, "TaskStatus.todo");
  assert.equal(out.priority, "TaskPriority.medium");
  assert.equal(out.recurrenceType, "RecurrenceType.none");
  assert.deepEqual(out.createdAt, { D: new Date(0).toISOString() });
  assert.equal("location" in out, false);
  assert.equal("completedAt" in out, false);
  assert.equal("firstViewedAt" in out, false);
  assert.equal("assigneeFirstOpenedAt" in out, false);
  assert.deepEqual(out.labels, ["a"]);
  assert.deepEqual((out.enhancedRecurrence as Record<string, unknown>).type, "none");
});

test("dartIsoString matches DateTime.toIso8601String for a local date", () => {
  assert.equal(dartIsoString(new Date(2026, 0, 2, 3, 4, 5, 6)), "2026-01-02T03:04:05.006");
});

test("tsFromDate / tsToDate round-trip milliseconds", () => {
  const d = new Date(2026, 5, 1, 10, 20, 30, 456);
  assert.equal(tsToDate(tsFromDate(d)).getTime(), d.getTime());
});

// ─── Notifications ─────────────────────────────────────────────────────────

test("critical changes and added assignees", () => {
  const a = task({ id: "x", title: "A", assignedTo: ["u1", "u2"] });
  assert.equal(criticalChanges(a, { ...a }), null);
  assert.equal(criticalChanges(a, { ...a, assignedTo: ["u2", "u1"] }), null);
  const c = criticalChanges(a, { ...a, title: "B", assignedTo: ["u1", "u3"] })!;
  assert.deepEqual(Object.keys(c).sort(), ["assignedTo", "title"]);
  assert.deepEqual(addedAssignees(a, { ...a, assignedTo: ["u1", "u3", "u3"] }), ["u3"]);
  const moved = criticalChanges(a, { ...a, dueDate: ts(new Date(2026, 11, 7, 12)) })!;
  assert.equal(moved.dueDate.new, "2026-12-07T12:00:00.000");
});

test("senderName: full name, else auth e-mail, else fallback", () => {
  assert.equal(senderName({ first_name: "Ada", last_name: "Lane" }, "a@x.test", "Unknown User"), "Ada Lane");
  assert.equal(senderName({}, "a@x.test", "Unknown User"), "a@x.test");
  assert.equal(senderName(null, null, "System Administrator"), "System Administrator");
});

// ─── Status ────────────────────────────────────────────────────────────────

test("withStatus stamps completion on the first move to done, keeps it after", () => {
  const due = new Date(2026, 11, 1, 9);
  const t = task({ id: "x", dueDate: ts(due) });
  const now = new Date(2026, 11, 4, 10);
  const done = withStatus(t, "done", now);
  assert.equal(done.overdueDaysAtCompletion, 3);
  assert.equal(tsToDate(done.completedAt!).getTime(), now.getTime());
  const back = withStatus(done, "todo", new Date(2026, 11, 9));
  assert.equal(back.overdueDaysAtCompletion, 3);
  const early = withStatus(t, "done", new Date(2026, 10, 30));
  assert.equal(early.overdueDaysAtCompletion, 0);
});

test("no-match application tasks cannot be submitted", () => {
  assert.equal(isNoMatchApplicationTask({ title: "Update Application form", description: "We were unable to match" }), true);
  assert.equal(isNoMatchApplicationTask({ title: "Application form", description: "all good" }), false);
});

// ─── Filters and tabs ──────────────────────────────────────────────────────

test("filters combine; due range covers the whole last day", () => {
  const list = [
    task({ id: "a", title: "Call parents", status: "done", priority: "high", labels: ["x"], createdBy: "me", assignedTo: ["u1"], dueDate: ts(new Date(2026, 11, 6, 23, 30)) }),
    task({ id: "b", title: "Other", description: "call later", isRecurring: true, assignedTo: ["u2"], dueDate: ts(new Date(2026, 11, 8)) }),
  ];
  assert.deepEqual(filterTasks(list, { ...NO_FILTERS, status: "done" }, "").map((t) => t.id), ["a"]);
  assert.deepEqual(filterTasks(list, NO_FILTERS, "CALL").map((t) => t.id), ["a", "b"]);
  assert.deepEqual(filterTasks(list, { ...NO_FILTERS, due: { start: new Date(2026, 11, 6), end: new Date(2026, 11, 6) } }, "").map((t) => t.id), ["a"]);
  assert.deepEqual(filterTasks(list, { ...NO_FILTERS, recurring: "oneTime" }, "").map((t) => t.id), ["a"]);
  assert.deepEqual(filterTasks(list, { ...NO_FILTERS, assignedTo: ["u2", "zz"] }, "").map((t) => t.id), ["b"]);
  assert.deepEqual(filterTasks(list, { ...NO_FILTERS, assignedBy: "me", labels: ["x"] }, "").map((t) => t.id), ["a"]);
});

test("tabs: all hides drafts and archived; today includes midnight; drafts are mine; offered follows the takeable order", () => {
  const now = new Date(2026, 11, 6, 15);
  const list = [
    task({ id: "mid", dueDate: ts(new Date(2026, 11, 6)), assignedTo: ["me"] }),
    task({ id: "draft", isDraft: true, createdBy: "me" }),
    task({ id: "otherDraft", isDraft: true, createdBy: "x" }),
    task({ id: "arch", isArchived: true, dueDate: ts(new Date(2026, 11, 6, 9)) }),
    task({ id: "tomorrow", dueDate: ts(new Date(2026, 11, 7)) }),
  ];
  assert.deepEqual(applyTab(list, "all", "me", now, []).map((t) => t.id), ["mid", "tomorrow"]);
  assert.deepEqual(applyTab(list, "today", "me", now, []).map((t) => t.id), ["mid"]);
  assert.deepEqual(applyTab(list, "my_tasks", "me", now, []).map((t) => t.id), ["mid"]);
  assert.deepEqual(applyTab(list, "drafts", "me", now, []).map((t) => t.id), ["draft"]);
  const states = [
    { taskId: "tomorrow", assignedTo: [], isOpen: true, offer: { offeredBy: "x", offeredByName: "", offeredAt: null } },
    { taskId: "mid", assignedTo: [], isOpen: true, offer: { offeredBy: "x", offeredByName: "", offeredAt: null } },
  ];
  assert.deepEqual(applyTab(list, "offered", "me", now, states).map((t) => t.id), ["tomorrow", "mid"]);
});

test("labels list keeps first-seen order", () => {
  assert.deepEqual(allLabels([task({ id: "a", labels: ["b", "a"] }), task({ id: "c", labels: ["a", "c"] })]), ["b", "a", "c"]);
});

// ─── Names ─────────────────────────────────────────────────────────────────

test("list names: full name, e-mail local part, short id, unknown", () => {
  assert.equal(listNameOf("abcdefgh", { first_name: " Sam ", last_name: "Reed" }), "Sam Reed");
  assert.equal(listNameOf("abcdefgh", { "e-mail": "sam.reed@test.alluwal.invalid" }), "Sam Reed");
  assert.equal(listNameOf("abcdefgh", {}), "User abcdef...");
  assert.equal(listNameOf("abcdefgh", null), "Unknown User");
  assert.equal(detailNameOf("abcdefghijklmnop", { name: "Display" }), "Display");
  assert.equal(detailNameOf("abcdefghijklmnop", {}), "abcdefghijkl…");
});

test("assignee summary", () => {
  assert.equal(assigneeSummary(["Sam Reed"]), "Sam Reed");
  assert.equal(assigneeSummary(["Sam Reed", "Ada Lane"]), "Sam, Ada");
  assert.equal(assigneeSummary(["Sam Reed", "Ada Lane", "Bo Kim"]), "Sam +2");
});

// ─── Recurrence ────────────────────────────────────────────────────────────

const rec = (p: Partial<Recurrence>): Recurrence => ({ ...NO_RECURRENCE, ...p });

test("recurrence descriptions match EnhancedRecurrence.description", () => {
  assert.equal(recurrenceDescription(rec({ type: "daily", excludedWeekdays: [6, 7], excludedDates: [new Date()] })), "Daily (excluding Sat, Sun) (1 specific dates excluded)");
  assert.equal(recurrenceDescription(rec({ type: "weekly", selectedWeekdays: [3, 1] })), "Weekly on Wed, Mon");
  assert.equal(recurrenceDescription(rec({ type: "monthly", selectedMonthDays: [1, 2, 23] })), "Monthly on 1st, 2nd, 23rd");
  assert.equal(recurrenceDescription(rec({ type: "monthly", selectedMonthDays: [1, 11, 12, 13] })), "Monthly on 4 selected days");
  assert.equal(recurrenceDescription(rec({ type: "yearly", selectedMonths: [1, 12] })), "Yearly in Jan, Dec");
});

test("occurrences walk day by day and respect exclusions and the end date", () => {
  const start = new Date(2026, 11, 7, 9); // Monday
  const weekly = generateOccurrences(rec({ type: "weekly", selectedWeekdays: [1, 3] }), start, 3);
  assert.deepEqual(weekly.map((d) => d.getDate()), [7, 9, 14]);
  const daily = generateOccurrences(rec({ type: "daily", excludedWeekdays: [2], excludedDates: [new Date(2026, 11, 9)], endDate: new Date(2026, 11, 12) }), start, 10);
  assert.deepEqual(daily.map((d) => d.getDate()), [7, 10, 11]);
  assert.deepEqual(generateOccurrences(rec({ type: "weekly" }), start, 3), [start]);
});

test("upcoming occurrences and their text", () => {
  const now = new Date(2026, 11, 6, 12);
  const up = upcomingOccurrences(rec({ type: "daily" }), new Date(2026, 11, 1, 9), now);
  assert.equal(up.length, 5);
  assert.equal(up[0].getTime(), now.getTime());
  assert.equal(occurrenceText(new Date(2026, 11, 6, 18, 5), now), "Today 6:05 PM");
  assert.equal(occurrenceText(new Date(2026, 11, 7, 9), now), "Tomorrow 9:00 AM");
  assert.equal(occurrenceText(new Date(2026, 11, 9, 9), now), "Wednesday, Dec 9 • 9:00 AM");
  assert.equal(occurrenceText(new Date(2027, 0, 20, 9), now), "Jan 20, 2027 • 9:00 AM");
});

test("picker rules: type switch clears other lists; toggles; excluded dates dedupe and sort", () => {
  const r = rec({ type: "weekly", selectedWeekdays: [2], excludedWeekdays: [1], selectedMonthDays: [3] });
  const m = switchRecurrenceKind(r, "monthly");
  assert.deepEqual([m.selectedWeekdays, m.excludedWeekdays, m.selectedMonthDays], [[], [], [3]]);
  assert.deepEqual(toggleInOrder([3, 1], 2), [3, 1, 2]);
  assert.deepEqual(toggleSorted([3, 1], 2), [1, 2, 3]);
  let x = addExcludedDate(rec({}), new Date(2026, 11, 9));
  x = addExcludedDate(x, new Date(2026, 11, 8));
  x = addExcludedDate(x, new Date(2026, 11, 9, 15));
  assert.deepEqual(x.excludedDates.map((d) => d.getDate()), [8, 9]);
});

test("edit dialog fix-up of stored recurrence", () => {
  const start = ts(new Date(2026, 11, 9)); // Wednesday the 9th
  assert.equal(recurrenceForEdit({ recurrence: rec({ selectedMonthDays: [5] }), recurrenceType: "none", startDate: null }, new Date()).type, "monthly");
  assert.deepEqual(recurrenceForEdit({ recurrence: rec({}), recurrenceType: "weekly", startDate: start }, new Date()).selectedWeekdays, [3]);
  assert.deepEqual(recurrenceForEdit({ recurrence: rec({}), recurrenceType: "monthly", startDate: start }, new Date()).selectedMonthDays, [9]);
});

// ─── Trading ───────────────────────────────────────────────────────────────

test("trade state: offers count only on open tasks", () => {
  const open = tradeStateOf("t", { status: "TaskStatus.todo", assignedTo: ["me"], offeredForTrade: true, offeredBy: "x" });
  assert.equal(canTake(open, "me"), true);
  assert.equal(canWithdraw(open, "x"), true);
  assert.equal(canOffer(open, "me"), false);
  const done = tradeStateOf("t", { status: "TaskStatus.done", assignedTo: ["me"], offeredForTrade: true, offeredBy: "x" });
  assert.equal(done.offer, null);
  assert.equal(canOffer(done, "me"), false);
  const fresh = tradeStateOf("t", { status: "TaskStatus.todo", assignedTo: "me" });
  assert.equal(canOffer(fresh, "me"), true);
  assert.equal(canOffer(fresh, "other"), false);
  const fromTask = tradeStateOfTask(parseTask("t", { status: "TaskStatus.todo", assignedTo: ["me"], offeredForTrade: true, offeredBy: "x" }));
  assert.deepEqual(fromTask, open);
});

test("take-over replaces the offerer in place without duplicates", () => {
  assert.deepEqual(assigneesAfterTakeOver(["a", "off", "b"], "off", "me"), ["a", "me", "b"]);
  assert.deepEqual(assigneesAfterTakeOver(["me", "off"], "off", "me"), ["me"]);
  assert.deepEqual(assigneesAfterTakeOver(["a"], "off", "me"), ["a", "me"]);
});

test("takeable offers: not mine, earliest first, no time last", () => {
  const s = (id: string, by: string, sec: number | null) => ({ taskId: id, assignedTo: [], isOpen: true, offer: { offeredBy: by, offeredByName: "", offeredAt: sec === null ? null : { seconds: sec, nanoseconds: 0 } } });
  assert.deepEqual(takeableBy([s("late", "x", 20), s("none", "x", null), s("mine", "me", 1), s("early", "y", 10)], "me").map((t) => t.taskId), ["early", "late", "none"]);
});

// ─── View tracking ─────────────────────────────────────────────────────────

test("view patch: first view, assignee open, per-assignee map; nothing when already recorded", () => {
  const p = viewPatch({ assignedTo: ["me", "Me@Test.Alluwal.Invalid"] }, "me", "me@test.alluwal.invalid", "SERVER", "NOW")!;
  assert.equal(p.firstViewedAt, "SERVER");
  assert.equal(p.firstOpenedAt, "SERVER");
  assert.deepEqual(Object.keys(p.assigneeFirstOpenedAt as object).sort(), ["Me@Test.Alluwal.Invalid", "me", "me@test.alluwal.invalid"]);
  assert.equal(viewPatch({ assignedTo: ["me"], firstViewedAt: 1, firstOpenedAt: 1, assigneeFirstOpenedAt: { me: 1 } }, "me", null, "S", "N"), null);
  assert.deepEqual(viewPatch({ assignedTo: ["x"] }, "me", null, "S", "N"), { firstViewedAt: "S" });
  assert.equal(viewPatch({ assignedTo: "me" }, "me", null, "S", "N"), null);
  assert.deepEqual(openedAtFor({ "A@B.C": { seconds: 1, nanoseconds: 0 } }, "a@b.c"), { seconds: 1, nanoseconds: 0 });
});

// ─── Files, formats, rows, cutover ─────────────────────────────────────────

test("attachment rules", () => {
  assert.equal(fileAllowed("Report.PDF", 100), true);
  assert.equal(fileAllowed("script.exe", 100), false);
  assert.equal(fileAllowed("big.png", 10 * 1024 * 1024 + 1), false);
  assert.equal(contentTypeOf("PNG"), "image/png");
  assert.equal(contentTypeOf("xyz"), "application/octet-stream");
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1536), "1.5 KB");
  assert.equal(formatFileSize(5 * 1024 * 1024), "5.0 MB");
});

test("date formats", () => {
  const d = new Date(2026, 11, 6, 0, 5);
  assert.equal(formatDate(d, "MMM d, h:mm a"), "Dec 6, 12:05 AM");
  assert.equal(formatDate(d, "MMM dd, yyyy • hh:mm a"), "Dec 06, 2026 • 12:05 AM");
});

test("multi-create validation", () => {
  assert.equal(multiRowsProblem([]), "Please add at least one task");
  assert.equal(multiRowsProblem([{ ...blankMultiRow(), title: " " }]), "Task 1: Please enter a title");
  assert.equal(multiRowsProblem([{ ...blankMultiRow(), title: "A" }]), "Task 1: Please assign to at least one user");
  assert.equal(multiRowsProblem([{ ...blankMultiRow(), title: "A", assignedTo: ["u"] }]), null);
});

test("cutover switch fails closed", () => {
  assert.equal(adminTasksCutoverAllows(null, "a"), false);
  assert.equal(adminTasksCutoverAllows({ mode: "all" }, ""), false);
  assert.equal(adminTasksCutoverAllows({ mode: " ALL " }, "a"), true);
  assert.equal(adminTasksCutoverAllows({ mode: "allowlist", adminIds: ["a"] }, "a"), true);
  assert.equal(adminTasksCutoverAllows({ mode: "allowlist", adminIds: ["a"] }, "b"), false);
  assert.equal(adminTasksCutoverAllows({ mode: "allowlist" }, "a"), false);
  assert.equal(adminTasksCutoverAllows({ mode: "off", adminIds: ["a"] }, "a"), false);
  assert.equal(adminTasksCutoverAllows({ mode: "weird" }, "a"), false);
});
