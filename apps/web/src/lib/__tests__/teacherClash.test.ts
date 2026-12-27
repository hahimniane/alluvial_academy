import assert from "node:assert/strict";
import test from "node:test";

import { findOwnClash, ownClassOf, skippedClashCount, skippedClashNote, type OwnClass } from "../teacherClash.ts";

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
