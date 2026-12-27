/**
 * What the Zoom room recorded for a class listed as missed. Made-up data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { classPresence, fullestPresence, sameHourCopies, presenceEventOf, taughtWithoutClockIn, type PresenceEvent } from "../auditPresence.ts";

const at = (hhmm: string) => new Date(`2026-11-07T${hhmm}:00Z`).getTime();
const ev = (uid: string, role: string, type: "arrived" | "departed", hhmm: string): PresenceEvent => ({ uid, role, type, atMs: at(hhmm) });
const START = at("19:00");
const END = at("20:00");

test("a teacher who stayed the whole class is counted from the start to the end of it", () => {
  const p = classPresence([ev("t", "teacher", "arrived", "18:55"), ev("s1", "student", "arrived", "19:02"), ev("t", "teacher", "departed", "20:07")], "t", START, END);
  assert.deepEqual(p, { recorded: true, teacherMinutes: 60, studentsSeen: 1 });
  assert.equal(taughtWithoutClockIn(p, 1), true);
});

test("somebody still in the room when the class ends is counted up to the end", () => {
  const p = classPresence([ev("t", "teacher", "arrived", "19:10")], "t", START, END);
  assert.equal(p.teacherMinutes, 50);
});

test("leaving and coming back adds the two stays, not the gap", () => {
  const p = classPresence(
    [ev("t", "teacher", "arrived", "19:00"), ev("t", "teacher", "departed", "19:20"), ev("t", "teacher", "arrived", "19:40"), ev("t", "teacher", "departed", "20:00")],
    "t",
    START,
    END,
  );
  assert.equal(p.teacherMinutes, 40);
});

test("a second arrival without a departure does not restart the stay", () => {
  const p = classPresence([ev("t", "teacher", "arrived", "19:00"), ev("t", "teacher", "arrived", "19:30"), ev("t", "teacher", "departed", "19:45")], "t", START, END);
  assert.equal(p.teacherMinutes, 45);
});

test("students in the room without the teacher is evidence of an absence, not of teaching", () => {
  const p = classPresence([ev("s1", "student", "arrived", "19:00"), ev("s2", "student", "arrived", "19:03"), ev("s1", "student", "departed", "19:15")], "t", START, END);
  assert.deepEqual(p, { recorded: true, teacherMinutes: 0, studentsSeen: 2 });
  assert.equal(taughtWithoutClockIn(p, 1), false);
});

test("no events means nothing is known, which is not the same as nobody came", () => {
  const p = classPresence([], "t", START, END);
  assert.deepEqual(p, { recorded: false, teacherMinutes: 0, studentsSeen: 0 });
  assert.equal(taughtWithoutClockIn(p, 1), false);
});

test("a few minutes in the room, or under half the class, is not teaching the class", () => {
  const brief = classPresence([ev("t", "teacher", "arrived", "19:00"), ev("t", "teacher", "departed", "19:04")], "t", START, END);
  assert.equal(taughtWithoutClockIn(brief, 1), false);
  const partial = classPresence([ev("t", "teacher", "arrived", "19:00"), ev("t", "teacher", "departed", "19:25")], "t", START, END);
  assert.equal(partial.teacherMinutes, 25);
  assert.equal(taughtWithoutClockIn(partial, 1), false);
  // Half of a two-hour class is an hour.
  assert.equal(taughtWithoutClockIn({ recorded: true, teacherMinutes: 59, studentsSeen: 1 }, 2), false);
  assert.equal(taughtWithoutClockIn({ recorded: true, teacherMinutes: 60, studentsSeen: 1 }, 2), true);
});

test("stored events are read from the shapes the bot writes, and bad ones are dropped", () => {
  assert.deepEqual(presenceEventOf({ uid: " t ", role: "teacher", type: "arrived", at: { toDate: () => new Date("2026-11-07T19:00:00Z") } }), {
    uid: "t",
    role: "teacher",
    type: "arrived",
    atMs: START,
  });
  assert.equal(presenceEventOf({ uid: "t", type: "waved", at: new Date() }), null);
  assert.equal(presenceEventOf({ uid: "", type: "arrived", at: new Date() }), null);
  assert.equal(presenceEventOf({ uid: "t", type: "arrived" }), null);
});

test("a class entered twice: the record of the hour may sit under either copy", () => {
  // Nobody clocked in for either copy. The audit keeps one as missed and
  // labels the other double-booked; the bot reported under the other one.
  const kept = classPresence([], "t", START, END);
  const copy = classPresence([ev("t", "teacher", "arrived", "19:02"), ev("s1", "student", "arrived", "19:03"), ev("t", "teacher", "departed", "19:58")], "t", START, END);
  const best = fullestPresence([kept, copy]);
  assert.deepEqual(best, { recorded: true, teacherMinutes: 56, studentsSeen: 1 });
  assert.equal(taughtWithoutClockIn(best, 1), true);
  // Two records of one hour are one hour, never added together.
  assert.equal(fullestPresence([copy, copy]).teacherMinutes, 56);
  assert.deepEqual(fullestPresence([kept, kept]), { recorded: false, teacherMinutes: 0, studentsSeen: 0 });
  assert.deepEqual(fullestPresence([]), { recorded: false, teacherMinutes: 0, studentsSeen: 0 });
});

test("the copies of a missed class are read from the audit's own class rows", () => {
  assert.deepEqual(
    sameHourCopies([
      { id: "a", status: "missed" },
      { id: "b", status: "doubleBooked", doubleBookedWith: "a" },
      { id: "c", status: "doubleBooked", doubleBookedWith: "a" },
      { id: "d", status: "doubleBooked", doubleBookedWith: "held" },
      { id: "e", status: "doubleBooked", doubleBookedWith: "" },
      { id: "f", status: "doubleBooked", doubleBookedWith: "f" },
    ]),
    { a: ["b", "c"], held: ["d"] },
  );
});
