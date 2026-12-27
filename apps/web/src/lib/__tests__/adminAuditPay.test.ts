/**
 * Hours and pay of the Audits page. Twins of functions/tests/aggregator.test.js
 * (itself the twin of test/core/utils/shift_session_aggregator_test.dart) and
 * of the class log / payment summary maths in lib/features/audit. Made-up data.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  AUDIT_STATUS_DOUBLE_BOOKED,
  isDoubleBookedStatus,
  buildClassLogRows,
  computeSession,
  computeTotalsFromRows,
  getShiftIdIndexKeys,
  hoursToHms,
  isShiftAfterStrictPolicy,
  isYearMonthAfterStrictPolicy,
  netAfterAdvances,
  parsePaymentSummary,
  payFigures,
  studentsForShift,
  toDate,
  workedMinutesCeil,
  classLogGrossPay,
  consistencyWarnings,
} from "../adminAuditPay.ts";

const ts = (iso: string) => ({ toDate: () => new Date(iso) });
const closeTo = (actual: number, expected: number, eps = 1e-6) =>
  assert.ok(Math.abs(actual - expected) <= eps, `${actual} is not ${expected}`);
const baseShift = () => ({ shift_start: ts("2026-04-17T09:00:00Z"), shift_end: ts("2026-04-17T10:00:00Z"), hourly_rate: 60.0 });
const seg = (a: string, b: string, status = "approved", extra: Record<string, unknown> = {}) => ({
  clock_in_timestamp: ts(a),
  clock_out_timestamp: ts(b),
  status,
  ...extra,
});
const zoomAttest = (status: string, day = "2026-04-18") => ({
  durationHours: 1.0,
  makeupApprovalStatus: status,
  responses: {
    makeup_occurred_at: day,
    makeup_start_time: "10:00",
    makeup_end_time: "11:00",
    makeup_delivery_mode: "zoom",
    makeup_zoom_host: "host",
    makeup_students_present: "A, B",
  },
});

test("touching clock-out then clock-in segments sum to the scheduled hour", () => {
  const r = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T09:47:00Z"), seg("2026-04-17T09:47:00Z", "2026-04-17T10:00:00Z")], []);
  closeTo(r.workedHours, 1.0);
  closeTo(r.realPay, 60.0);
});

test("one-minute gap: minutes add", () => {
  const r = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T09:47:00Z"), seg("2026-04-17T09:48:00Z", "2026-04-17T10:00:00Z")], []);
  closeTo(r.workedHours, 59 / 60);
});

test("heavy overlap reduces to one survivor", () => {
  const r = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T10:00:00Z"), seg("2026-04-17T09:05:00Z", "2026-04-17T09:55:00Z")], []);
  closeTo(r.workedHours, 1.0);
});

test("non-overlapping segments cap at scheduled", () => {
  const r = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T09:50:00Z"), seg("2026-04-17T09:50:00Z", "2026-04-17T10:20:00Z")], []);
  closeTo(r.workedHours, 1.0);
  closeTo(r.realPay, 60.0);
});

test("pay buckets follow the timesheet status", () => {
  const paid = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T10:00:00Z", "paid")], []);
  closeTo(paid.payPaid, 60);
  closeTo(paid.payApproved + paid.payPending, 0);
  const approved = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T10:00:00Z", "approved")], []);
  closeTo(approved.payApproved, 60);
  const pending = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T10:00:00Z", "pending")], []);
  closeTo(pending.payPending, 60);
});

test("proportional cap-down when stored pay exceeds scheduled × rate", () => {
  const r = computeSession(
    baseShift(),
    [
      seg("2026-04-17T09:00:00Z", "2026-04-17T09:30:00Z", "paid", { payment_amount: 60.0 }),
      seg("2026-04-17T09:30:00Z", "2026-04-17T10:00:00Z", "pending", { payment_amount: 60.0 }),
    ],
    [],
  );
  closeTo(r.realPay, 60);
  closeTo(r.payPaid, 30);
  closeTo(r.payPending, 30);
});

test("rejected timesheets are ignored", () => {
  const r = computeSession(baseShift(), [seg("2026-04-17T09:00:00Z", "2026-04-17T10:00:00Z", "rejected")], []);
  assert.equal(r.hasPunchedTimesheets, false);
  closeTo(r.realPay, 0);
});

test("form-only (legacy, no makeup status) pays into pending", () => {
  const r = computeSession({ ...baseShift(), form_completed: true }, [], [{ durationHours: 1.0 }]);
  closeTo(r.workedHours, 1);
  closeTo(r.realPay, 60);
  closeTo(r.payPending, 60);
});

test("form-only pending without attestation, or rejected, pays nothing", () => {
  closeTo(computeSession(baseShift(), [], [{ durationHours: 1.0, makeupApprovalStatus: "pending", responses: {} }]).realPay, 0);
  closeTo(computeSession(baseShift(), [], [zoomAttest("rejected")]).realPay, 0);
});

test("form-only pending with full attestation pays; other mode needs detail", () => {
  const live = zoomAttest("pending");
  (live.responses as Record<string, string>).makeup_delivery_mode = "livekit";
  closeTo(computeSession(baseShift(), [], [live]).workedHours, 1);
  const other = {
    durationHours: 1.0,
    makeupApprovalStatus: "pending",
    responses: { makeup_occurred_at: "2026-04-18", makeup_start_time: "10:00", makeup_end_time: "11:00", makeup_delivery_mode: "other", makeup_students_present: "A" },
  };
  closeTo(computeSession(baseShift(), [], [other]).workedHours, 0);
  closeTo(computeSession(baseShift(), [], [{ ...other, responses: { ...other.responses, makeup_other_detail: "Meet link" } }]).workedHours, 1);
});

test("form hours are capped at the scheduled hours", () => {
  const r = computeSession(baseShift(), [], [{ durationHours: 3 }]);
  closeTo(r.workedHours, 1);
});

test("workedMinutesCeil", () => {
  assert.equal(workedMinutesCeil(30.5 / 60), 31);
  assert.equal(workedMinutesCeil(1), 60);
  assert.equal(workedMinutesCeil(0), 0);
});

test("strict clock policy: cutoff is midnight New York on 2026-11-01", () => {
  assert.equal(isShiftAfterStrictPolicy(new Date("2026-11-01T00:00:00Z")), false);
  assert.equal(isShiftAfterStrictPolicy(new Date("2026-11-01T03:59:59Z")), false);
  assert.equal(isShiftAfterStrictPolicy(new Date("2026-11-01T04:00:00Z")), true);
  assert.equal(isShiftAfterStrictPolicy(null), false);
  assert.equal(isYearMonthAfterStrictPolicy("2026-10"), false);
  assert.equal(isYearMonthAfterStrictPolicy("2026-11"), true);
  assert.equal(isYearMonthAfterStrictPolicy("2027-01"), true);
  assert.equal(isYearMonthAfterStrictPolicy(""), false);
});

test("strict clock policy: a form alone pays nothing from Nov 2026, clock-in still pays", () => {
  const post = { shift_start: ts("2026-11-05T09:00:00Z"), shift_end: ts("2026-11-05T10:00:00Z"), hourly_rate: 60.0 };
  const formOnly = computeSession(post, [], [zoomAttest("approved", "2026-11-05")]);
  closeTo(formOnly.realPay, 0);
  assert.equal(formOnly.hasForm, true);
  assert.equal(formOnly.hasPunchedTimesheets, false);
  const before = { shift_start: ts("2026-11-01T03:30:00Z"), shift_end: ts("2026-11-01T04:30:00Z"), hourly_rate: 60.0 };
  closeTo(computeSession(before, [], [zoomAttest("approved", "2026-10-31")]).workedHours, 1);
  const clocked = computeSession(post, [seg("2026-11-05T09:00:00Z", "2026-11-05T10:00:00Z")], []);
  closeTo(clocked.realPay, 60);
});

test("toDate reads client, admin and JSON timestamps, Dates and ISO strings", () => {
  assert.equal(toDate({ seconds: 1, nanoseconds: 500_000_000 })?.getTime(), 1500);
  assert.equal(toDate({ _seconds: 2, _nanoseconds: 0 })?.getTime(), 2000);
  assert.equal(toDate("2026-04-17T09:00:00Z")?.toISOString(), "2026-04-17T09:00:00.000Z");
  assert.equal(toDate("2026-04-17")?.getDate(), 17);
  assert.equal(toDate("nope"), null);
  assert.equal(toDate(42), null);
});

test("shift id index keys cover the doubled template prefix", () => {
  assert.deepEqual(getShiftIdIndexKeys("tpl_abc"), ["tpl_abc", "tpl_tpl_abc"]);
  assert.deepEqual(getShiftIdIndexKeys("tpl_tpl_abc"), ["tpl_tpl_abc", "tpl_abc"]);
  assert.deepEqual(getShiftIdIndexKeys("s1"), ["s1"]);
  assert.deepEqual(getShiftIdIndexKeys(" "), []);
});

const audit = () => ({
  detailedShifts: [
    { id: "s2", start: ts("2026-10-03T14:00:00Z"), end: ts("2026-10-03T15:00:00Z"), hourly_rate: 20, status: "completed", subject: "math", title: "T - Math - Kid A" },
    { id: "s1", start: ts("2026-10-02T14:00:00Z"), end: ts("2026-10-02T15:30:00Z"), hourly_rate: 20, status: "completed", subject_display_name: "Reading" },
    { id: "s3", start: ts("2026-10-04T14:00:00Z"), end: ts("2026-10-04T15:00:00Z"), hourly_rate: 20, status: "scheduled" },
    { id: "s4", start: ts("2026-10-05T14:00:00Z"), end: ts("2026-10-05T15:00:00Z"), hourly_rate: 25, status: "missed" },
    { id: "", start: ts("2026-10-06T14:00:00Z"), status: "completed" },
  ],
  detailedTimesheets: [
    { shift_id: "s2", clock_in_timestamp: ts("2026-10-03T14:00:00Z"), clock_out_timestamp: ts("2026-10-03T14:45:00Z"), status: "approved" },
  ],
  detailedForms: [{ shiftId: "s1", durationHours: 1.0, responses: { lessonCovered: "Ch. 2", sessionQuality: "Good" } }],
  paymentSummary: parsePaymentSummary({
    totalGrossPayment: 35,
    totalPenalties: 2,
    totalBonuses: 5,
    totalNetPayment: 38,
    adminAdjustment: 1,
    shiftPaymentAdjustments: { s2: 1.5 },
    coachAdjustmentLines: [
      { id: "a", type: "bonus", amount: 4, reason: "Great month" },
      { id: "b", type: "penalty", amount: 3, reason: "Late", penalty_reason: "late_clock_in" },
    ],
    advancePayments: [{ formResponseId: "f", amount: -6 }],
  }),
});

test("class log rows: hidden idle rows, sources, adjustments, order by start", () => {
  const rows = buildClassLogRows(audit());
  assert.deepEqual(rows.map((r) => r.shiftId), ["s1", "s2", "s4"]);
  const [s1, s2, s4] = rows;
  assert.equal(s1.paymentSource, "Form Duration");
  closeTo(s1.formHours, 1);
  closeTo(s1.workedHours, 0);
  closeTo(s1.baseAmount, 20);
  assert.equal(s1.subject, "Reading");
  assert.equal(s1.lessonCovered, "Ch. 2");
  assert.equal(s2.paymentSource, "Timesheet");
  closeTo(s2.workedHours, 0.75);
  closeTo(s2.baseAmount, 15);
  closeTo(s2.finalPayment, 16.5);
  assert.equal(s4.paymentSource, "None");
  assert.equal(s4.statusRaw, "missed");
  const totals = computeTotalsFromRows(rows);
  closeTo(totals.totalWorkedFromTs, 0.75);
  closeTo(totals.totalFormHours, 1);
  closeTo(totals.grossBySource, 35);
  closeTo(totals.sumFinalPay, 36.5);
  assert.deepEqual(totals.rateHoursByRate, [[20, 1.75]]);
});

test("payment figures: gross from rows, then stored adjustments, coach lines and advances", () => {
  const a = audit();
  const p = payFigures(a)!;
  closeTo(p.gross, 35);
  closeTo(p.coachDelta, 1);
  closeTo(p.advanceDeduction, 6);
  closeTo(p.net, 35 - 2 + 5 + 1 + 1 - 6);
  closeTo(p.adjustmentImpact, 5 - 2 + 1 + 1);
  closeTo(netAfterAdvances(a.paymentSummary), 35 - 2 + 5 + 1 + 1 - 6);
  closeTo(classLogGrossPay(a), 35);
  assert.equal(payFigures({ ...a, paymentSummary: null }), null);
  assert.deepEqual(consistencyWarnings(a), []);
});

test("class log helpers", () => {
  assert.equal(hoursToHms(0), "—");
  assert.equal(hoursToHms(1.5), "01:30:00");
  assert.equal(studentsForShift(audit().detailedShifts, "s2"), "Kid A");
  assert.equal(studentsForShift(audit().detailedShifts, "zz"), "—");
});

test("a double-booked class stays in the class log and is not read as missed", () => {
  const rows = buildClassLogRows({
    detailedShifts: [
      { id: "held", start: ts("2026-11-11T20:00:00Z"), end: ts("2026-11-11T21:00:00Z"), duration: 1, status: "fullyCompleted", hourlyRate: 4 },
      { id: "copy", start: ts("2026-11-11T20:00:00Z"), end: ts("2026-11-11T21:00:00Z"), duration: 1, status: AUDIT_STATUS_DOUBLE_BOOKED, doubleBookedWith: "held", hourlyRate: 4 },
      // A class with no pay and no absence is still left out, as before.
      { id: "quiet", start: ts("2026-11-12T20:00:00Z"), end: ts("2026-11-12T21:00:00Z"), duration: 1, status: "scheduled", hourlyRate: 4 },
    ],
    detailedTimesheets: [{ shift_id: "held", ...seg("2026-11-11T20:00:00Z", "2026-11-11T21:00:00Z") }],
    detailedForms: [],
    paymentSummary: null,
  });
  assert.deepEqual(rows.map((r) => r.shiftId).sort(), ["copy", "held"]);
  const copy = rows.find((r) => r.shiftId === "copy")!;
  assert.equal(isDoubleBookedStatus(copy.statusRaw), true);
  assert.equal(copy.statusRaw.toLowerCase().includes("missed"), false);
  assert.equal(copy.finalPayment, 0);
});
