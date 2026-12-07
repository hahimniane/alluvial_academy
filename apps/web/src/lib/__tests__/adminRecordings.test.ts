import test from "node:test";
import assert from "node:assert/strict";
import { parseRecording, studentBuckets, type People } from "../parentRecordings.ts";
import {
  adminActiveRole,
  adminHeaderSubtitle,
  adminHeaderTitle,
  adminLevelOf,
  adminSearchHint,
  backOneLevel,
  canGoBack,
  isAdminRole,
  recordingsForTeacher,
  teacherBuckets,
  teacherKey,
  teacherSubtitle,
} from "../adminRecordings.ts";

const rec = (id: string, extra: Record<string, unknown>) =>
  parseRecording({ recordingId: id, filePath: `recordings/${id}.mp4`, status: "ended", canPlay: true, ...extra });

const recordings = [
  rec("r1", { teacherId: "zz_t1", teacherName: "Stored One", studentIds: ["zz_s1", "zz_s2"], startedAtIso: "2026-11-20T15:00:00.000Z" }),
  rec("r2", { teacherId: "zz_t1", studentIds: ["zz_s1"], startedAtIso: "2026-11-25T15:00:00.000Z" }),
  rec("r3", { teacherId: "zz_t2", studentIds: ["zz_s3"], startedAtIso: "2026-11-22T15:00:00.000Z" }),
  rec("r4", { teacherName: "Nameonly Teacher", studentIds: [] }),
  rec("r5", { studentIds: ["zz_s4"] }),
];

const people: People = {
  zz_t1: { id: "zz_t1", name: "Ada Teacher", email: "ada@example.test", phone: "+1 555 010 2000" },
  zz_t2: { id: "zz_t2", name: "bo Teacher", email: "bo@example.test", phone: "" },
};

test("teacher key: id, else name:, else unknown_teacher", () => {
  assert.equal(teacherKey(recordings[0]), "zz_t1");
  assert.equal(teacherKey(recordings[3]), "name:Nameonly Teacher");
  assert.equal(teacherKey(recordings[4]), "unknown_teacher");
});

test("teacher cards: newest first, undated last by lower-cased name, with counts", () => {
  const buckets = teacherBuckets(recordings, people, "");
  assert.deepEqual(
    buckets.map((b) => [b.key, b.name, b.recordings.length, b.studentCount]),
    [
      ["zz_t1", "Ada Teacher", 2, 2],
      ["zz_t2", "bo Teacher", 1, 1],
      ["name:Nameonly Teacher", "Nameonly Teacher", 1, 0],
      ["unknown_teacher", "Unknown Teacher", 1, 1],
    ],
  );
  assert.equal(buckets[0].latestDate?.toISOString(), "2026-11-25T15:00:00.000Z");
  assert.equal(teacherSubtitle(buckets[0]), "2 students · 2 recordings");
  assert.equal(teacherSubtitle(buckets[1]), "1 student · 1 recording");
});

test("teacher search: name, e-mail, phone and id", () => {
  const keys = (q: string) => teacherBuckets(recordings, people, q).map((b) => b.key);
  assert.deepEqual(keys("ada t"), ["zz_t1"]);
  assert.deepEqual(keys("BO@EXAMPLE"), ["zz_t2"]);
  assert.deepEqual(keys("555 010 2000"), ["zz_t1"]);
  assert.deepEqual(keys("zzt2"), ["zz_t2"]);
  assert.deepEqual(keys("nameonly"), ["name:Nameonly Teacher"]);
  assert.deepEqual(keys("nobody"), []);
});

test("picking a teacher narrows the student level to that teacher's recordings", () => {
  const forT1 = recordingsForTeacher(recordings, "zz_t1", true);
  assert.deepEqual(forT1.map((r) => r.recordingId), ["r1", "r2"]);
  assert.deepEqual(studentBuckets(forT1, {}, "").map((b) => b.id), ["zz_s1", "zz_s2"]);
  assert.equal(recordingsForTeacher(recordings, null, true).length, 5);
  assert.equal(recordingsForTeacher(recordings, "zz_t1", false).length, 5, "no teacher level, no narrowing");
});

test("levels, back and header follow the admin flow", () => {
  const none = { teacherKey: null, studentId: null, dateKey: null, shiftKey: null };
  assert.equal(adminLevelOf(none, true), "teachers");
  assert.equal(adminLevelOf(none, false), "students");
  const t = { ...none, teacherKey: "zz_t1" };
  assert.equal(adminLevelOf(t, true), "students");
  assert.equal(canGoBack(none, true), false);
  assert.equal(canGoBack(t, true), true);
  assert.equal(canGoBack(t, false), false);
  const deep = { teacherKey: "zz_t1", studentId: "zz_s1", dateKey: "2026-11-25", shiftKey: "shift:x" };
  assert.equal(adminLevelOf(deep, true), "fragments");
  assert.deepEqual(backOneLevel(deep), { ...deep, shiftKey: null });
  assert.deepEqual(backOneLevel(backOneLevel(backOneLevel(backOneLevel(deep)))), none);
  assert.equal(adminHeaderTitle("teachers", null), "Teachers");
  assert.equal(adminHeaderTitle("students", null), "Students");
  assert.equal(adminHeaderSubtitle("teachers", { teachers: 1, students: 0, dates: 0, shifts: 0 }, null), "1 teacher");
  assert.equal(adminHeaderSubtitle("students", { teachers: 1, students: 3, dates: 0, shifts: 0 }, null), "3 students");
  assert.equal(adminSearchHint("teachers"), "Search teacher...");
  assert.equal(adminSearchHint("students"), "Search student...");
  assert.equal(adminSearchHint("shifts"), "Search class or subject...");
});

test("the role sent to the callables is the admin's active role", () => {
  assert.equal(adminActiveRole("super_admin"), "super_admin");
  assert.equal(adminActiveRole(" Admin "), "admin");
  assert.equal(adminActiveRole("teacher"), "admin");
  assert.equal(adminActiveRole(null), "admin");
  assert.equal(isAdminRole("admin"), true);
  assert.equal(isAdminRole("super_admin"), true);
  assert.equal(isAdminRole("teacher"), false);
  assert.equal(isAdminRole(null), false);
});
