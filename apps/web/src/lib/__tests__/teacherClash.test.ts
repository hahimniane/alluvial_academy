import assert from "node:assert/strict";
import test from "node:test";

import { findOwnClash, findSlotClash, ownClassOf, skippedClashCount, skippedClashNote, weekdayIndex, type OwnClass } from "../teacherClash.ts";

const at = (h: number, m = 0, day = 7) => new Date(Date.UTC(2026, 10, day, h, m));
const cls = (id: string, sh: number, eh: number, status = "scheduled", day = 7): OwnClass => ({ id, title: `Class ${id}`, start: at(sh, 0, day), end: at(eh, 0, day), status });

test("a time inside another class is a clash, and the class is named", () => {
  const mine = [cls("a", 14, 15)];
  assert.equal(findOwnClash(mine, at(14), at(15))?.id, "a");
  assert.equal(findOwnClash(mine, at(14, 30), at(15, 30))?.title, "Class a");
  assert.equal(findOwnClash(mine, at(13, 30), at(14, 1))?.id, "a");
});

test("back-to-back classes are not a clash", () => {
  const mine = [cls("a", 14, 15)];
  assert.equal(findOwnClash(mine, at(15), at(16)), null);
  assert.equal(findOwnClash(mine, at(13), at(14)), null);
});

test("cancelled and deleted classes hold no time", () => {
  assert.equal(findOwnClash([cls("a", 14, 15, "cancelled"), cls("b", 14, 15, "Deleted")], at(14), at(15)), null);
});

test("the class being moved does not clash with itself", () => {
  const mine = [cls("a", 14, 15), cls("b", 16, 17)];
  assert.equal(findOwnClash(mine, at(14, 30), at(15, 30), "a"), null);
  assert.equal(findOwnClash(mine, at(16, 30), at(17, 30), "a")?.id, "b");
});

test("with several clashes the earliest is the one named", () => {
  const mine = [cls("late", 15, 16), cls("early", 14, 15)];
  assert.equal(findOwnClash(mine, at(14, 30), at(15, 30))?.id, "early");
});

test("a class on another day, or one without times, is ignored", () => {
  const mine: OwnClass[] = [cls("a", 14, 15, "scheduled", 8), { id: "b", start: null, end: null, status: "scheduled" }];
  assert.equal(findOwnClash(mine, at(14), at(15)), null);
});

test("a stored class is read with the name the teacher knows it by", () => {
  const stamp = (d: Date) => ({ toDate: () => d });
  const c = ownClassOf("x", { auto_generated_name: " Quran - Group B ", subject: "quran", shift_start: stamp(at(14)), shift_end: stamp(at(15)), status: "scheduled" });
  assert.deepEqual(c, { id: "x", title: "Quran - Group B", start: at(14), end: at(15), status: "scheduled" });
  assert.equal(ownClassOf("y", { custom_name: "Tajweed", auto_generated_name: "Other" }).title, "Tajweed");
  assert.equal(ownClassOf("z", {}).start, null);
});

test("dates left out of a repeating class are counted from the server's answer", () => {
  assert.equal(skippedClashCount({ templateId: "t", generated: { created: 8, skippedConflicts: 2 } }), 2);
  assert.equal(skippedClashCount({ templateId: "t", generated: { created: 10, skippedConflicts: 0 } }), 0);
  // Generation failed on the server: nothing to report.
  assert.equal(skippedClashCount({ templateId: "t", generated: null }), 0);
  assert.equal(skippedClashCount(undefined), 0);
  assert.equal(skippedClashCount({ generated: { skippedConflicts: "x" } }), 0);
});

test("the note is only written when dates were left out", () => {
  assert.equal(skippedClashNote(0), "");
  assert.equal(skippedClashNote(1), " 1 date was left out because the teacher already has a class at that time.");
  assert.equal(skippedClashNote(3), " 3 dates were left out because the teacher already has a class at that time.");
});

/* ------------------------------------------------- job board slots -- */

// Monday 2 November 2026, 12:00 UTC (7:00 AM in New York, after the clock change).
const NOW = new Date(Date.UTC(2026, 10, 2, 12, 0));
const utc = (day: number, h: number, m = 0) => new Date(Date.UTC(2026, 10, day, h, m));
const weekly = (id: string, day: number, sh: number, eh: number, status = "scheduled"): OwnClass => ({ id, title: `Class ${id}`, start: utc(day, sh), end: utc(day, eh), status });

test("weekday names are read short or long, any case", () => {
  assert.equal(weekdayIndex("Mon"), 1);
  assert.equal(weekdayIndex("saturday"), 6);
  assert.equal(weekdayIndex(" Sun "), 0);
  assert.equal(weekdayIndex("Someday"), null);
  assert.equal(weekdayIndex(""), null);
});

test("a slot on a day and hour the teacher already teaches is flagged, with the class", () => {
  // Saturday 7 Nov, 4 PM New York = 21:00 UTC.
  const mine = [weekly("sat", 7, 21, 22)];
  const hit = findSlotClash(mine, ["Sat", "Sun"], "4:00 PM - 5:00 PM", "America/New_York", NOW);
  assert.equal(hit?.clash.id, "sat");
  assert.equal(hit?.start.toISOString(), "2026-11-07T21:00:00.000Z");
  assert.equal(hit?.end.toISOString(), "2026-11-07T22:00:00.000Z");
});

test("the same hour on a day the request does not ask for is free", () => {
  const mine = [weekly("sat", 7, 21, 22)];
  assert.equal(findSlotClash(mine, ["Mon", "Wed"], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
});

test("the slot is read in the family's time zone, not the teacher's", () => {
  // The class is 16:00-17:00 UTC on Saturday: 4 PM in Conakry, 11 AM in New York.
  const mine = [weekly("sat", 7, 16, 17)];
  assert.equal(findSlotClash(mine, ["Sat"], "4:00 PM - 5:00 PM", "Africa/Conakry", NOW)?.clash.id, "sat");
  assert.equal(findSlotClash(mine, ["Sat"], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
  assert.equal(findSlotClash(mine, ["Sat"], "11:00 AM - 12:00 PM", "America/New_York", NOW)?.clash.id, "sat");
});

test("back-to-back, cancelled, and classes beyond two weeks do not flag a slot", () => {
  assert.equal(findSlotClash([weekly("a", 7, 22, 23)], ["Sat"], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
  assert.equal(findSlotClash([weekly("b", 7, 21, 22, "cancelled")], ["Sat"], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
  // Saturday 21 Nov is the third Saturday from now.
  assert.equal(findSlotClash([weekly("c", 21, 21, 22)], ["Sat"], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
  // The second Saturday is still inside the window.
  assert.equal(findSlotClash([weekly("d", 14, 21, 22)], ["Sat"], "4:00 PM - 5:00 PM", "America/New_York", NOW)?.clash.id, "d");
});

test("a slot earlier today that is already over is not compared with today", () => {
  // Monday 9:00-10:00 UTC has passed at 12:00 UTC; the next Monday still counts.
  const today = [weekly("today", 2, 9, 10)];
  assert.equal(findSlotClash(today, ["Mon"], "9:00 AM - 10:00 AM", "UTC", NOW), null);
  assert.equal(findSlotClash([weekly("next", 9, 9, 10)], ["Mon"], "9:00 AM - 10:00 AM", "UTC", NOW)?.clash.id, "next");
});

test("a slot that crosses midnight is compared as one class", () => {
  // 11:30 PM - 12:30 AM Saturday in UTC runs into Sunday.
  const mine = [weekly("late", 8, 0, 1)];
  assert.equal(findSlotClash(mine, ["Sat"], "11:30 PM - 12:30 AM", "UTC", NOW)?.clash.id, "late");
});

test("a request with no days, no zone, or an unreadable slot flags nothing", () => {
  const mine = [weekly("sat", 7, 21, 22)];
  assert.equal(findSlotClash(mine, [], "4:00 PM - 5:00 PM", "America/New_York", NOW), null);
  assert.equal(findSlotClash(mine, ["Sat"], "4:00 PM - 5:00 PM", "", NOW), null);
  assert.equal(findSlotClash(mine, ["Sat"], "afternoon", "America/New_York", NOW), null);
  assert.equal(findSlotClash(mine, ["Sat"], "4:00 PM - 5:00 PM", "Not/AZone", NOW), null);
});
