import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PAUSE_REQUEST_MAX_CLASSES,
  canLiftPause,
  canRequestPause,
  latestPauseRequestByShift,
  parsePauseRequest,
  pauseDays,
  pauseQuickPicks,
  pauseReasonLabel,
  pauseSelection,
  pauseStateFor,
  pendingPauseShiftIds,
  type PauseRequest,
} from "../pauseRequests.ts";
import type { SeriesShift } from "../shiftTrading.ts";

const NOW = new Date("2027-01-04T12:00:00Z");
const at = (iso: string) => new Date(iso);
const ts = (iso: string) => ({ toDate: () => new Date(iso) });

const request = (over: Record<string, unknown> = {}): PauseRequest =>
  parsePauseRequest("req_1", {
    teacher_id: "teacher_1",
    teacher_name: "Teacher One",
    shift_ids: ["s1", "s2"],
    classes: [
      { shift_id: "s1", title: "Quran class", start: ts("2027-01-06T14:00:00Z"), end: ts("2027-01-06T15:00:00Z"), student_names: ["Student One"] },
      { shift_id: "s2", title: "Quran class", start: ts("2027-01-13T14:00:00Z"), end: ts("2027-01-13T15:00:00Z"), student_names: ["Student One"] },
    ],
    reason_category: "travel",
    notes: "Away that week",
    status: "pending",
    created_at: ts("2027-01-04T09:00:00Z"),
    ...over,
  });

const series = (id: string, start: string, over: Partial<SeriesShift> = {}): SeriesShift => ({
  id,
  seriesId: "T1",
  isPublished: false,
  status: "scheduled",
  start: at(start),
  end: new Date(at(start).getTime() + 3600e3),
  teacherId: "teacher_1",
  ...over,
});

test("a request is read with its classes, reason and state", () => {
  const parsed = request();
  assert.equal(parsed.status, "pending");
  assert.deepEqual(parsed.shiftIds, ["s1", "s2"]);
  assert.equal(parsed.classes[1].start?.toISOString(), "2027-01-13T14:00:00.000Z");
  assert.deepEqual(parsed.classes[0].studentNames, ["Student One"]);
  assert.equal(pauseReasonLabel(parsed.reasonCategory), "Travel");
  assert.equal(parsed.lifted, false);
});

test("an unknown status reads as pending and an unknown reason as Other", () => {
  assert.equal(request({ status: "something" }).status, "pending");
  assert.equal(pauseReasonLabel("nonsense"), "Other");
});

test("a teacher can ask only for a scheduled class that has not started and is not already waiting", () => {
  assert.equal(canRequestPause({ status: "scheduled", start: at("2027-01-06T14:00:00Z") }, NOW), true);
  assert.equal(canRequestPause({ status: "scheduled", start: at("2027-01-04T11:00:00Z") }, NOW), false);
  assert.equal(canRequestPause({ status: "missed", start: at("2027-01-06T14:00:00Z") }, NOW), false);
  assert.equal(canRequestPause({ status: "cancelled", start: at("2027-01-06T14:00:00Z") }, NOW), false);
  assert.equal(canRequestPause({ status: "scheduled", start: null }, NOW), false);
  assert.equal(canRequestPause({ status: "scheduled", start: at("2027-01-06T14:00:00Z") }, NOW, true), false);
});

test("the newest request speaks for a class, and a withdrawn one says nothing", () => {
  const declined = request({ status: "declined", decline_reason: "Exam week", created_at: ts("2027-01-02T09:00:00Z") });
  const withdrawn = { ...request({ status: "withdrawn", created_at: ts("2027-01-03T09:00:00Z") }), id: "req_2" };
  const byShift = latestPauseRequestByShift([declined, withdrawn]);
  assert.equal(byShift.get("s1")?.status, "declined");
  const pending = { ...request({ shift_ids: ["s1"], created_at: ts("2027-01-04T10:00:00Z") }), id: "req_3" };
  const next = latestPauseRequestByShift([declined, withdrawn, pending]);
  assert.equal(next.get("s1")?.id, "req_3");
  assert.equal(next.get("s2")?.status, "declined");
});

test("only requests still waiting mark their classes as requested", () => {
  const waiting = pendingPauseShiftIds([request(), { ...request({ status: "approved", shift_ids: ["s9"] }), id: "req_9" }]);
  assert.deepEqual([...waiting].sort(), ["s1", "s2"]);
});

test("a class shows what its request did to it", () => {
  assert.equal(pauseStateFor(undefined, "s1", "scheduled"), null);
  assert.equal(pauseStateFor(request(), "s1", "scheduled"), "waiting");
  assert.equal(pauseStateFor(request({ status: "declined" }), "s1", "scheduled"), "declined");
  const approved = request({ status: "approved", paused_shift_ids: ["s1"], skipped: [{ shift_id: "s2", why: "started" }] });
  assert.equal(pauseStateFor(approved, "s1", "cancelled"), "paused");
  assert.equal(pauseStateFor(approved, "s2", "scheduled"), "left");
  // Put back by an admin: the class is scheduled again.
  assert.equal(pauseStateFor(approved, "s1", "scheduled"), "left");
  assert.equal(pauseStateFor(request({ status: "withdrawn" }), "s1", "scheduled"), null);
});

test("the day list is the opened class plus the upcoming days of its series, marking those already requested", () => {
  const opened = series("s1", "2027-01-06T14:00:00Z");
  const shifts = [
    opened,
    series("s2", "2027-01-13T14:00:00Z"),
    series("s3", "2027-01-20T14:00:00Z", { isPublished: true }),
    series("past", "2027-01-01T14:00:00Z"),
    series("other", "2027-01-08T14:00:00Z", { seriesId: "T2" }),
    series("missed", "2027-01-27T14:00:00Z", { status: "missed" }),
  ];
  const days = pauseDays(opened, shifts, new Set(["s2"]), NOW);
  assert.deepEqual(days.map((day) => `${day.id}:${day.state}`), ["s1:open", "s2:requested", "s3:open"]);
  assert.deepEqual(pauseSelection(days, ["s1", "s2", "s3", "ghost"]), ["s1", "s3"]);
  const picks = pauseQuickPicks(days, "s1");
  assert.deepEqual(picks.find((pick) => pick.kind === "only")?.ids, ["s1"]);
  assert.ok(picks.every((pick) => !pick.ids.includes("s2")));
});

test("a one-off class lists only itself, and a selection never passes the server's limit", () => {
  const single = series("solo", "2027-01-06T14:00:00Z", { seriesId: "" });
  assert.deepEqual(pauseDays(single, [single, series("s2", "2027-01-13T14:00:00Z")], new Set(), NOW).map((day) => day.id), ["solo"]);
  const many = Array.from({ length: 25 }, (_, index) => ({ id: `d${index}`, start: new Date(NOW.getTime() + (index + 1) * 3600e3), end: null, state: "open" as const }));
  assert.equal(pauseSelection(many, many.map((day) => day.id)).length, PAUSE_REQUEST_MAX_CLASSES);
});

test("an approved pause can be lifted while one of its paused classes is still ahead", () => {
  const approved = request({ status: "approved", paused_shift_ids: ["s1", "s2"] });
  assert.equal(canLiftPause(approved, NOW), true);
  assert.equal(canLiftPause(approved, at("2027-01-14T00:00:00Z")), false);
  assert.equal(canLiftPause(request({ status: "approved", paused_shift_ids: ["s1"], lifted_at: ts("2027-01-05T00:00:00Z") }), NOW), false);
  assert.equal(canLiftPause(request(), NOW), false);
  // Only the skipped class is still ahead: nothing left to put back.
  assert.equal(canLiftPause(request({ status: "approved", paused_shift_ids: ["s1"] }), at("2027-01-07T00:00:00Z")), false);
});
