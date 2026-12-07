import test from "node:test";
import assert from "node:assert/strict";
import { STRICT_CLOCK_POLICY_CUTOFF_MICROS, computeSessionWithoutForms, getScheduledHours, timestampMicros } from "../shiftSessionAggregator.ts";

// Mirrors test/core/utils/shift_session_aggregator_test.dart for the call
// Timesheet Review makes (no form responses).

const ts = (d: Date) => {
  const ms = d.getTime();
  const seconds = Math.floor(ms / 1000);
  return { seconds, nanoseconds: (ms - seconds * 1000) * 1e6, toDate: () => new Date(ms) };
};
const at = (h: number, m: number) => ts(new Date(2026, 3, 17, h, m));
const close = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-6, `${a} ≉ ${b}`);
const shift = () => ({ shift_start: at(9, 0), shift_end: at(10, 0), hourly_rate: 60.0 });
const sheet = (a: [number, number], b: [number, number], extra: Record<string, unknown> = {}) => ({ clock_in_timestamp: at(...a), clock_out_timestamp: at(...b), status: "approved", ...extra });

test("touching clock-out then clock-in: both segments sum to the scheduled hour", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [9, 47]), sheet([9, 47], [10, 0])]);
  close(r.workedHours, 1);
  close(r.realPay, 60);
});

test("one-minute gap between segments: minutes add", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [9, 47]), sheet([9, 48], [10, 0])]);
  close(r.workedHours, 59 / 60);
});

test("heavy overlap keeps a single survivor", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [10, 0]), sheet([9, 5], [9, 55])]);
  close(r.workedHours, 1);
});

test("non-overlapping segments are capped to the scheduled duration", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [9, 50]), sheet([9, 50], [10, 20])]);
  close(r.workedHours, 1);
  close(r.realPay, 60);
});

test("pay buckets follow the survivor's status", () => {
  for (const [status, key] of [
    ["paid", "payPaid"],
    ["approved", "payApproved"],
    ["pending", "payPending"],
  ] as const) {
    const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [10, 0], { status })]);
    close(r[key], 60);
    close(r.payPaid + r.payApproved + r.payPending, r.realPay);
  }
});

test("proportional cap-down when pay exceeds scheduled × rate", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [9, 30], { status: "paid", payment_amount: 60.0 }), sheet([9, 30], [10, 0], { status: "pending", payment_amount: 60.0 })]);
  close(r.realPay, 60);
  close(r.payPaid, 30);
  close(r.payPending, 30);
});

test("rejected sheets and sheets without a valid clock pair are ignored", () => {
  const r = computeSessionWithoutForms(shift(), [sheet([9, 0], [10, 0], { status: "rejected" }), { clock_in_timestamp: at(9, 0), status: "approved" }]);
  assert.equal(r.hasPunchedTimesheets, false);
  close(r.workedHours, 0);
});

test("before the strict policy, a shift that claims a form counts its reported hours (capped)", () => {
  const r = computeSessionWithoutForms({ ...shift(), form_completed: true, reported_hours: 2 }, []);
  close(r.workedHours, 1);
  close(r.payPending, 60);
  assert.equal(r.hasForm, true);
});

test("after the strict policy cutoff, a form-only class is zero", () => {
  const start = ts(new Date(Date.UTC(2026, 10, 5, 9, 0)));
  const end = ts(new Date(Date.UTC(2026, 10, 5, 10, 0)));
  const r = computeSessionWithoutForms({ shift_start: start, shift_end: end, hourly_rate: 60, form_completed: true }, []);
  close(r.workedHours, 0);
  close(r.realPay, 0);
  assert.equal(r.hasForm, true);
  assert.equal(r.hasPunchedTimesheets, false);
});

test("after the strict policy cutoff, a valid clock pair pays normally", () => {
  const s = { shift_start: ts(new Date(Date.UTC(2026, 10, 5, 9))), shift_end: ts(new Date(Date.UTC(2026, 10, 5, 10))), hourly_rate: 60 };
  const r = computeSessionWithoutForms(s, [{ clock_in_timestamp: s.shift_start, clock_out_timestamp: s.shift_end, status: "approved" }]);
  close(r.workedHours, 1);
  close(r.realPay, 60);
});

test("strict policy cutoff is midnight Nov 1 2026 in New York", () => {
  assert.equal(STRICT_CLOCK_POLICY_CUTOFF_MICROS, Date.UTC(2026, 10, 1, 4) * 1000);
});

test("scheduled hours fall back to duration_minutes then duration", () => {
  close(getScheduledHours({ duration_minutes: 90 }), 1.5);
  close(getScheduledHours({ duration: "2" }), 2);
  close(getScheduledHours({ shift_start: at(9, 0), shift_end: at(9, 30) }), 0.5);
});

test("worked seconds truncate like Duration.inSeconds", () => {
  const start = { seconds: 100, nanoseconds: 900_000_000, toDate: () => new Date(100_900) };
  const end = { seconds: 160, nanoseconds: 100_000_000, toDate: () => new Date(160_100) };
  assert.equal(timestampMicros(start), 100_900_000);
  const r = computeSessionWithoutForms({ hourly_rate: 0 }, [{ clock_in_timestamp: start, clock_out_timestamp: end, status: "pending" }]);
  close(r.workedHours, 59 / 3600);
});
