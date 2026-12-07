/**
 * TypeScript port of lib/core/utils/shift_session_aggregator.dart
 * (ShiftSessionAggregator.computeSession), for the call Timesheet Review makes:
 * one shift's timesheet documents, no form responses. Keep the two in step.
 *
 * Times are compared in whole microseconds, as Dart does after
 * Timestamp.toDate() (seconds * 1e6 + nanoseconds ~/ 1000), so the worked
 * seconds (Duration.inSeconds, truncated) come out identical.
 */

import { dartSort } from "./dartSort.ts";

type Data = Record<string, unknown>;

/** The strict clock policy cutoff (AuditPolicyConstants.strictClockPolicyCutoffUtc): 2026-11-01 00:00 in New York. */
export const STRICT_CLOCK_POLICY_CUTOFF_MICROS = Date.parse("2026-11-01T00:00:00-04:00") * 1000;

type TimestampLike = { seconds: number; nanoseconds: number };

export function isTimestampLike(value: unknown): value is TimestampLike & { toDate: () => Date } {
  if (!value || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.seconds === "number" && typeof v.nanoseconds === "number" && typeof v.toDate === "function";
}

/** Timestamp → microseconds since epoch, exactly like Dart's Timestamp.microsecondsSinceEpoch. */
export function timestampMicros(value: TimestampLike): number {
  return value.seconds * 1_000_000 + Math.trunc(value.nanoseconds / 1000);
}

/** ShiftSessionAggregator._toDate: Timestamp, Date or a parseable string → microseconds. */
export function toMicros(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (isTimestampLike(value)) return timestampMicros(value);
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime() * 1000;
  if (typeof value === "string") {
    const ms = Date.parse(value);
    return Number.isNaN(ms) ? null : ms * 1000;
  }
  return null;
}

/** ShiftSessionAggregator._toDouble. */
export function toDouble(value: unknown, fallback = 0): number {
  if (value === null || value === undefined) return fallback;
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    // double.tryParse accepts surrounding whitespace and rejects an empty string.
    if (trimmed === "") return fallback;
    const parsed = Number(trimmed);
    return Number.isNaN(parsed) ? fallback : parsed;
  }
  return fallback;
}

export type ShiftSessionResult = {
  workedHours: number;
  realPay: number;
  payPaid: number;
  payApproved: number;
  payPending: number;
  hasPunchedTimesheets: boolean;
  hasForm: boolean;
};

const EMPTY: ShiftSessionResult = {
  workedHours: 0,
  realPay: 0,
  payPaid: 0,
  payApproved: 0,
  payPending: 0,
  hasPunchedTimesheets: false,
  hasForm: false,
};

/** Duration.inSeconds between two microsecond instants (truncated toward zero). */
const secondsBetween = (endMicros: number, startMicros: number) => Math.trunc((endMicros - startMicros) / 1_000_000);

/** AuditPolicyConstants.isShiftAfterStrictPolicy. */
export function isShiftAfterStrictPolicy(shiftStartMicros: number | null): boolean {
  if (shiftStartMicros === null) return false;
  return shiftStartMicros >= STRICT_CLOCK_POLICY_CUTOFF_MICROS;
}

/** ShiftSessionAggregator.getScheduledHours. */
export function getScheduledHours(shift: Data): number {
  const start = toMicros(shift.shift_start ?? shift.start);
  const end = toMicros(shift.shift_end ?? shift.end);
  if (start !== null && end !== null && end > start) return secondsBetween(end, start) / 3600;
  const mins = toDouble(shift.duration_minutes, 0);
  if (mins > 0) return mins / 60;
  return toDouble(shift.duration, 0);
}

const clockIn = (ts: Data) => toMicros(ts.clock_in_time ?? ts.clock_in_timestamp);
const clockOut = (ts: Data) => toMicros(ts.clock_out_time ?? ts.clock_out_timestamp);
const isRejected = (ts: Data) => typeof ts.status === "string" && ts.status.toLowerCase() === "rejected";

/** True only when two [in, out) ranges share positive overlap; touching ends stay separate. */
const overlaps = (aStart: number, aEnd: number, bStart: number, bEnd: number) => Math.max(aStart, bStart) < Math.min(aEnd, bEnd);

const storedPay = (ts: Data) => {
  const paymentAmount = toDouble(ts.payment_amount, 0);
  if (paymentAmount > 0) return paymentAmount;
  return toDouble(ts.total_pay, 0);
};

/**
 * ShiftSessionAggregator.computeSession(shift, timesheets, []) — Timesheet
 * Review never passes form responses, so the form branch reduces to the
 * shift's own form claim.
 */
export function computeSessionWithoutForms(shift: Data, timesheets: Data[]): ShiftSessionResult {
  const scheduledHours = getScheduledHours(shift);
  const shiftRate = toDouble(shift.hourly_rate, 0);
  const shiftStart = toMicros(shift.shift_start ?? shift.start);
  const shiftEnd = toMicros(shift.shift_end ?? shift.end);

  type Valid = { ts: Data; ci: number; co: number };
  const valid: Valid[] = [];
  for (const ts of timesheets) {
    if (isRejected(ts)) continue;
    const ci = clockIn(ts);
    const co = clockOut(ts);
    if (ci !== null && co !== null && co > ci) valid.push({ ts, ci, co });
  }

  if (valid.length === 0) {
    const claim = shift.form_response_id;
    const shiftClaimsForm = shift.form_completed === true || (claim !== null && claim !== undefined && String(claim) !== "");
    if (isShiftAfterStrictPolicy(shiftStart)) {
      return { ...EMPTY, hasForm: shiftClaimsForm };
    }
    // No forms are passed, so a form-only class counts only on the shift's own claim.
    if (shiftClaimsForm) {
      let formHours = toDouble(shift.reported_hours, -1);
      if (formHours < 0) formHours = toDouble(shift.reportedHours, 0);
      if (formHours <= 0) formHours = scheduledHours;
      const capped = Math.min(formHours, scheduledHours);
      const pay = capped * shiftRate;
      return { workedHours: capped, realPay: pay, payPaid: 0, payApproved: 0, payPending: pay, hasPunchedTimesheets: false, hasForm: true };
    }
    return { ...EMPTY };
  }

  // Dart's own (unstable) sort, so equal clock-ins keep Flutter's order.
  dartSort(valid, (a, b) => a.ci - b.ci);

  const groups: Valid[][] = [];
  for (const item of valid) {
    const group = groups.find((g) => g.some((m) => overlaps(item.ci, item.co, m.ci, m.co)));
    if (group) group.push(item);
    else groups.push([item]);
  }

  let totalWorked = 0;
  let totalPay = 0;
  let payPaid = 0;
  let payApproved = 0;
  let payPending = 0;

  for (const group of groups) {
    let survivor: Data | null = null;
    let survivorWorked = 0;
    for (const { ts, ci, co } of group) {
      let start = ci;
      let end = co;
      if (shiftStart !== null && start < shiftStart) start = shiftStart;
      if (shiftEnd !== null && end > shiftEnd) end = shiftEnd;
      const worked = end > start ? secondsBetween(end, start) / 3600 : 0;
      if (survivor === null) {
        survivor = ts;
        survivorWorked = worked;
      } else if (worked > survivorWorked + 0.01) {
        survivor = ts;
        survivorWorked = worked;
      } else if (Math.abs(worked - survivorWorked) <= 0.01) {
        const payA = storedPay(ts);
        const payB = storedPay(survivor);
        if (payA > payB) {
          survivor = ts;
          survivorWorked = worked;
        } else if (payA === payB) {
          const actA = toMicros(ts.updated_at ?? ts.created_at) ?? 0;
          const actB = toMicros(survivor.updated_at ?? survivor.created_at) ?? 0;
          if (actA > actB) {
            survivor = ts;
            survivorWorked = worked;
          }
        }
      }
    }
    if (survivor === null) continue;
    totalWorked += survivorWorked;

    let rate = toDouble(survivor.hourly_rate, 0);
    if (rate <= 0) rate = toDouble(survivor.hourlyRate, 0);
    if (rate <= 0) rate = shiftRate;

    const paymentAmount = toDouble(survivor.payment_amount, 0);
    const tPay = toDouble(survivor.total_pay, 0);
    const segmentPay = paymentAmount > 0 ? paymentAmount : tPay > 0 ? tPay : survivorWorked * rate;
    totalPay += segmentPay;

    const status = typeof survivor.status === "string" ? survivor.status : "pending";
    if (status === "paid") payPaid += segmentPay;
    else if (status === "approved") payApproved += segmentPay;
    else payPending += segmentPay;
  }

  if (totalWorked > scheduledHours && scheduledHours > 0) totalWorked = scheduledHours;

  const maxPay = scheduledHours * shiftRate;
  if (totalPay > maxPay && maxPay > 0) {
    const ratio = maxPay / totalPay;
    payPaid *= ratio;
    payApproved *= ratio;
    payPending *= ratio;
    totalPay = maxPay;
  }

  return {
    workedHours: totalWorked,
    realPay: totalPay,
    payPaid,
    payApproved,
    payPending,
    hasPunchedTimesheets: true,
    hasForm: shift.form_completed === true,
  };
}
