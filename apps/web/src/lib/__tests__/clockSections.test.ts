import assert from "node:assert/strict";
import { test } from "node:test";
import {
  clockSectionOf,
  clockShiftFor,
  formatClockedHours,
  initialSection,
  mergeClockShifts,
  nextClockBoundary,
  openClockIn,
  runningShift,
  sectionHours,
  sectionSignal,
  sectionsOf,
  startOfClockWeek,
  type ClockedEntry,
  type ClockShift,
} from "../clockSections.ts";

const HOUR = 3600_000;
// Wednesday 16 June 2027, 10:00 on the machine's own clock.
const NOW = new Date(2027, 5, 16, 10, 0, 0);

const entry = (over: Partial<ClockedEntry>): ClockedEntry => ({
  section: "teaching",
  status: "pending",
  clockIn: new Date(2027, 5, 15, 9, 0, 0),
  durationMs: HOUR,
  running: false,
  ...over,
});

const shift = (over: Partial<ClockShift>): ClockShift => ({
  category: "teaching",
  start: new Date(2027, 5, 16, 9, 30, 0),
  end: new Date(2027, 5, 16, 10, 30, 0),
  clockedIn: false,
  ...over,
});

test("a class is taught; duties, meetings and trainings are leadership", () => {
  assert.equal(clockSectionOf("teaching"), "teaching");
  assert.equal(clockSectionOf(" Teaching "), "teaching");
  assert.equal(clockSectionOf(""), "teaching");
  assert.equal(clockSectionOf(undefined), "teaching");
  assert.equal(clockSectionOf("leadership"), "leadership");
  assert.equal(clockSectionOf("meeting"), "leadership");
  assert.equal(clockSectionOf("Training"), "leadership");
});

test("the week starts on Monday", () => {
  assert.deepEqual(startOfClockWeek(NOW), new Date(2027, 5, 14));
  assert.deepEqual(startOfClockWeek(new Date(2027, 5, 20, 23, 59)), new Date(2027, 5, 14)); // Sunday
  assert.deepEqual(startOfClockWeek(new Date(2027, 5, 14, 0, 0)), new Date(2027, 5, 14)); // Monday
});

test("teaching and leadership hours are summed apart", () => {
  const entries = [
    entry({ durationMs: 2 * HOUR }),
    entry({ section: "leadership", durationMs: 5 * HOUR }),
    entry({ section: "leadership", durationMs: 1.5 * HOUR, clockIn: new Date(2027, 5, 16, 8, 0) }),
  ];
  assert.deepEqual(sectionHours(entries, "teaching", NOW), { weekMs: 2 * HOUR, monthMs: 2 * HOUR });
  assert.deepEqual(sectionHours(entries, "leadership", NOW), { weekMs: 6.5 * HOUR, monthMs: 6.5 * HOUR });
});

test("an entry belongs to the week and month it was clocked in", () => {
  const entries = [
    entry({ clockIn: new Date(2027, 5, 13, 23, 30), durationMs: HOUR }), // Sunday before: month only
    entry({ clockIn: new Date(2027, 5, 14, 0, 0), durationMs: 2 * HOUR }), // Monday 00:00: week and month
    entry({ clockIn: new Date(2027, 4, 31, 22, 0), durationMs: 4 * HOUR }), // last month
    entry({ clockIn: new Date(2027, 5, 21, 0, 0), durationMs: 8 * HOUR }), // next Monday: month only
    entry({ clockIn: new Date(2027, 6, 1, 0, 0), durationMs: 16 * HOUR }), // next month
  ];
  assert.deepEqual(sectionHours(entries, "teaching", NOW), { weekMs: 2 * HOUR, monthMs: 11 * HOUR });
});

test("a week that straddles two months counts in the week and only its own month", () => {
  // Thursday 1 July 2027; the week began Monday 28 June.
  const now = new Date(2027, 6, 1, 12, 0);
  const entries = [entry({ clockIn: new Date(2027, 5, 29, 9, 0), durationMs: 3 * HOUR }), entry({ clockIn: new Date(2027, 6, 1, 9, 0), durationMs: HOUR })];
  assert.deepEqual(sectionHours(entries, "teaching", now), { weekMs: 4 * HOUR, monthMs: HOUR });
});

test("rejected, running and empty entries never count", () => {
  const entries = [
    entry({ status: "Rejected", durationMs: 3 * HOUR }),
    entry({ running: true, durationMs: 3 * HOUR }),
    entry({ clockIn: null, durationMs: 3 * HOUR }),
    entry({ durationMs: 0 }),
    entry({ durationMs: Number.NaN }),
    entry({ status: "approved", durationMs: HOUR }),
    entry({ status: "draft", durationMs: HOUR }),
  ];
  assert.deepEqual(sectionHours(entries, "teaching", NOW), { weekMs: 2 * HOUR, monthMs: 2 * HOUR });
  assert.deepEqual(sectionHours([], "leadership", NOW), { weekMs: 0, monthMs: 0 });
});

test("hours read as hours and minutes", () => {
  assert.equal(formatClockedHours(0), "0h");
  assert.equal(formatClockedHours(59_000), "0h");
  assert.equal(formatClockedHours(45 * 60_000), "45m");
  assert.equal(formatClockedHours(3 * HOUR), "3h");
  assert.equal(formatClockedHours(3.5 * HOUR), "3h 30m");
  assert.equal(formatClockedHours(41.25 * HOUR), "41h 15m");
  assert.equal(formatClockedHours(-5), "0h");
  assert.equal(formatClockedHours(Number.NaN), "0h");
});

test("each section's clock is on its own class or duty", () => {
  const lesson = shift({});
  const duty = shift({ category: "leadership", start: new Date(2027, 5, 16, 8, 0), end: new Date(2027, 5, 16, 12, 0) });
  const shifts = [lesson, duty];
  assert.equal(clockShiftFor(shifts, "teaching", NOW), lesson);
  assert.equal(clockShiftFor(shifts, "leadership", NOW), duty);
});

test("a section with nothing in its clock-in window has no clock", () => {
  const later = shift({ start: new Date(2027, 5, 16, 14, 0), end: new Date(2027, 5, 16, 15, 0) });
  const over = shift({ start: new Date(2027, 5, 16, 7, 0), end: new Date(2027, 5, 16, 8, 0) });
  assert.equal(clockShiftFor([later, over], "teaching", NOW), null);
  assert.equal(clockShiftFor([later, over], "leadership", NOW), null);
  assert.equal(clockShiftFor([shift({ start: null })], "teaching", NOW), null);
});

test("clock-in opens a minute before the start and closes at the end", () => {
  const soon = shift({ start: new Date(2027, 5, 16, 10, 1, 0), end: new Date(2027, 5, 16, 11, 0) });
  assert.equal(clockShiftFor([soon], "teaching", NOW), soon);
  const notYet = shift({ start: new Date(2027, 5, 16, 10, 1, 1), end: new Date(2027, 5, 16, 11, 0) });
  assert.equal(clockShiftFor([notYet], "teaching", NOW), null);
  const ending = shift({ start: new Date(2027, 5, 16, 9, 0), end: new Date(2027, 5, 16, 10, 0, 0) });
  assert.equal(clockShiftFor([ending], "teaching", NOW), ending);
});

test("the running session wins, then the class that started last", () => {
  const first = shift({ start: new Date(2027, 5, 16, 9, 0) });
  const second = shift({ start: new Date(2027, 5, 16, 9, 45) });
  assert.equal(clockShiftFor([second, first], "teaching", NOW), second);
  assert.equal(clockShiftFor([first, second], "teaching", NOW), second);
  const running = shift({ start: new Date(2027, 5, 16, 9, 15), end: new Date(2027, 5, 16, 10, 15), clockedIn: true });
  assert.equal(clockShiftFor([second, first, running], "teaching", NOW), running);
  assert.equal(runningShift([second, first, running], NOW), running);
  assert.equal(runningShift([second, first], NOW), null);
});

test("in the last minute of one class, a clock-in goes to the class that is starting", () => {
  // 11:00-12:00 then 12:00-13:00, and the teacher presses at 11:59:30.
  const at = new Date(2027, 5, 16, 11, 59, 30);
  const ending = shift({ id: "a", start: new Date(2027, 5, 16, 11, 0), end: new Date(2027, 5, 16, 12, 0) });
  const starting = shift({ id: "b", start: new Date(2027, 5, 16, 12, 0), end: new Date(2027, 5, 16, 13, 0) });
  assert.equal(openClockIn([ending, starting], at), starting);
  assert.equal(clockShiftFor([ending, starting], "teaching", at), starting);
  // Two minutes earlier the next class is not open yet: the current one is all there is.
  assert.equal(openClockIn([ending, starting], new Date(2027, 5, 16, 11, 57, 30)), ending);
  // Two copies of the same class: always the same one, whatever order they came in.
  const twin = { ...starting, id: "c" };
  assert.equal(openClockIn([twin, starting], at), starting);
  assert.equal(openClockIn([starting, twin], at), starting);
});

test("a cancelled class is never clocked into", () => {
  const cancelled = shift({ status: "cancelled" });
  const kept = shift({ start: new Date(2027, 5, 16, 9, 0), status: "scheduled" });
  assert.equal(openClockIn([cancelled], NOW), null);
  assert.equal(openClockIn([cancelled, kept], NOW), kept);
  assert.equal(clockShiftFor([{ ...cancelled, status: " Cancelled " }], "teaching", NOW), null);
});

test("a session left open on a class that is over does not hide the next clock-in", () => {
  // The page was loaded during the 9:00 class and never read again. That
  // class ended at 10:00; it is 10:00:30 and the 10:00 class has begun.
  const at = new Date(2027, 5, 16, 10, 0, 30);
  const stale = shift({ id: "a", start: new Date(2027, 5, 16, 9, 0), end: new Date(2027, 5, 16, 10, 0), clockedIn: true });
  const next = shift({ id: "b", start: new Date(2027, 5, 16, 10, 0), end: new Date(2027, 5, 16, 11, 0) });
  assert.equal(clockShiftFor([stale, next], "teaching", at), next);
  assert.equal(runningShift([stale, next], at), null);
  // While the class is still on, the session is the one shown.
  assert.equal(clockShiftFor([stale, next], "teaching", new Date(2027, 5, 16, 9, 59, 30)), stale);
});

test("the page knows when to look again: a clock-in opening or a class ending", () => {
  const first = shift({ start: new Date(2027, 5, 16, 9, 0), end: new Date(2027, 5, 16, 10, 30) });
  const second = shift({ start: new Date(2027, 5, 16, 14, 0), end: new Date(2027, 5, 16, 15, 0) });
  assert.deepEqual(nextClockBoundary([second, first], NOW), new Date(2027, 5, 16, 10, 30));
  assert.deepEqual(nextClockBoundary([second, first], new Date(2027, 5, 16, 10, 30)), new Date(2027, 5, 16, 13, 59));
  assert.deepEqual(nextClockBoundary([second, first], new Date(2027, 5, 16, 13, 59)), new Date(2027, 5, 16, 15, 0));
  assert.equal(nextClockBoundary([second, first], new Date(2027, 5, 16, 15, 0)), null);
  assert.equal(nextClockBoundary([shift({ start: null, end: null })], NOW), null);
});

test("re-reading today keeps the rest of the list and drops what is gone", () => {
  const item = (id: string, start: Date) => ({ id, start });
  const lastMonth = item("old", new Date(2027, 4, 10, 9, 0));
  const todayMoved = item("moved", new Date(2027, 5, 16, 9, 0));
  const todayDeleted = item("deleted", new Date(2027, 5, 16, 12, 0));
  const nextWeek = item("later", new Date(2027, 5, 23, 9, 0));
  const fresh = [item("moved", new Date(2027, 5, 16, 15, 0)), item("new", new Date(2027, 5, 16, 11, 0))];
  const merged = mergeClockShifts([lastMonth, todayMoved, todayDeleted, nextWeek], fresh, NOW);
  assert.deepEqual(merged.map((s) => s.id), ["old", "new", "moved", "later"]);
  assert.deepEqual(merged.find((s) => s.id === "moved")?.start, new Date(2027, 5, 16, 15, 0));
});

test("a section says when it is running or ready", () => {
  const duty = shift({ category: "meeting" });
  assert.equal(sectionSignal([duty], "leadership", NOW), "ready");
  assert.equal(sectionSignal([duty], "teaching", NOW), null);
  assert.equal(sectionSignal([{ ...duty, clockedIn: true }], "leadership", NOW), "running");
});

test("a person has a section for each kind of shift or entry they own", () => {
  assert.deepEqual(sectionsOf([], []), ["teaching"]);
  assert.deepEqual(sectionsOf([shift({})], []), ["teaching"]);
  assert.deepEqual(sectionsOf([shift({ category: "leadership" })], []), ["leadership"]);
  assert.deepEqual(sectionsOf([shift({ category: "leadership" })], [{ section: "teaching" }]), ["teaching", "leadership"]);
  assert.deepEqual(sectionsOf([], [{ section: "leadership" }, { section: "teaching" }]), ["teaching", "leadership"]);
});

test("the page opens on the section that needs the person", () => {
  const both = ["teaching", "leadership"] as const;
  const lesson = shift({});
  const duty = shift({ category: "leadership" });
  assert.equal(initialSection([], both, NOW), "teaching");
  assert.equal(initialSection([duty], both, NOW), "leadership");
  assert.equal(initialSection([lesson, duty], both, NOW), "teaching");
  assert.equal(initialSection([lesson, { ...duty, clockedIn: true }], both, NOW), "leadership");
  assert.equal(initialSection([], ["leadership"], NOW), "leadership");
  assert.equal(initialSection([], [], NOW), "teaching");
});
