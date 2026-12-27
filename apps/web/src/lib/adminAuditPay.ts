/**
 * Hours and pay of a teacher audit, as pure logic. Ports of
 *   - lib/core/utils/shift_session_aggregator.dart (ShiftSessionAggregator),
 *   - lib/core/utils/makeup_class_attestation.dart (form-only makeup gate),
 *   - lib/core/constants/audit_policy.dart (strict clock policy),
 *   - lib/features/audit/services/audit_class_log_row_builder.dart,
 *   - the payment maths of PaymentSummary (teacher_audit_full.dart) and of the
 *     audit detail panel / evaluation tab / message composer.
 * Keep each function in step with its Dart twin; the unit tests mirror the
 * Dart and Jest tests of the same code.
 */

type Data = Record<string, unknown>;

// ── Dart value semantics ─────────────────────────────────────────────────────

const isRecord = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);

/** Dart DateTime.tryParse for the shapes stored here: a date alone is local midnight. */
function parseDateString(v: string): Date | null {
  const s = v.trim();
  if (!s) return null;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (dateOnly) return new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
  const ms = Date.parse(s.includes(" ") && !s.includes("T") ? s.replace(" ", "T") : s);
  return Number.isNaN(ms) ? null : new Date(ms);
}

/**
 * A stored instant: Firestore Timestamp (client or admin SDK, or its
 * `{seconds, nanoseconds}` JSON), Date, or an ISO string. Mirrors
 * ShiftSessionAggregator._toDate.
 */
export function toDate(v: unknown): Date | null {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (typeof v === "string") return parseDateString(v);
  if (isRecord(v)) {
    const fn = (v as { toDate?: unknown }).toDate;
    if (typeof fn === "function") {
      const d = (fn as () => unknown).call(v);
      return d instanceof Date ? d : null;
    }
    const seconds = v.seconds ?? v._seconds;
    const nanos = v.nanoseconds ?? v._nanoseconds ?? 0;
    if (typeof seconds === "number") return new Date(seconds * 1000 + Math.floor(Number(nanos) / 1e6));
  }
  return null;
}

/** Firestore Timestamp only (Dart `(x as Timestamp?)?.toDate()`); other shapes are null. */
export function timestampToDate(v: unknown): Date | null {
  if (v instanceof Date || typeof v === "string") return null;
  return toDate(v);
}

/** ShiftSessionAggregator._toDouble. */
export function toDouble(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  if (typeof v === "number") return v;
  if (typeof v === "string") {
    const t = v.trim();
    if (t === "") return fallback;
    const n = Number(t);
    return Number.isNaN(n) ? fallback : n;
  }
  return fallback;
}

/** Dart `(v as num?)?.toDouble() ?? fallback`: numbers only. */
export const numOr = (v: unknown, fallback = 0): number => (typeof v === "number" && Number.isFinite(v) ? v : fallback);

/** Dart Duration.inSeconds of (b − a). */
const secondsBetween = (a: Date, b: Date): number => Math.trunc((b.getTime() - a.getTime()) / 1000);

/** Dart double.toStringAsFixed (same rounding as Number.toFixed for these values). */
export const fixed = (v: number, digits = 2): string => (Object.is(v, -0) ? 0 : v).toFixed(digits);

/** Dart double.round(): half away from zero. */
export const dartRound = (v: number): number => (v < 0 ? -Math.round(-v) : Math.round(v));

// ── Strict clock policy (audit_policy.dart) ──────────────────────────────────

export const STRICT_CLOCK_POLICY_EFFECTIVE_DATE = "2026-11-01";
/** Midnight 2026-11-01 in New York (still EDT, UTC-4). */
export const STRICT_CLOCK_POLICY_CUTOFF = new Date("2026-11-01T00:00:00-04:00");

export function isShiftAfterStrictPolicy(shiftStart: Date | null): boolean {
  if (!shiftStart) return false;
  return shiftStart.getTime() >= STRICT_CLOCK_POLICY_CUTOFF.getTime();
}

export function isYearMonthAfterStrictPolicy(yearMonth: string | null | undefined): boolean {
  const ym = (yearMonth ?? "").trim();
  if (!ym) return false;
  return ym >= STRICT_CLOCK_POLICY_EFFECTIVE_DATE.slice(0, 7);
}

// ── Makeup attestation (makeup_class_attestation.dart) ───────────────────────

const nonEmpty = (v: unknown): boolean => v !== null && v !== undefined && String(v).trim() !== "";

export function responsesHaveRequiredKeys(responses: Data): boolean {
  if (!nonEmpty(responses.makeup_occurred_at)) return false;
  if (!nonEmpty(responses.makeup_start_time)) return false;
  if (!nonEmpty(responses.makeup_end_time)) return false;
  const rawMode = responses.makeup_delivery_mode;
  const mode = rawMode === null || rawMode === undefined ? "" : String(rawMode).trim().toLowerCase();
  if (!nonEmpty(mode)) return false;
  if (mode === "in_person") {
    if (!nonEmpty(responses.makeup_location)) return false;
  } else if (mode === "zoom" || mode === "livekit") {
    if (!nonEmpty(responses.makeup_zoom_host)) return false;
  } else if (mode === "other") {
    if (!nonEmpty(responses.makeup_other_detail)) return false;
  } else {
    return false;
  }
  return nonEmpty(responses.makeup_students_present);
}

export function isLegacyMakeupWorkflow(form: Data): boolean {
  const raw = form.makeupApprovalStatus;
  if (raw === null || raw === undefined) return true;
  return String(raw).trim() === "";
}

export function formEligibleForFormOnlyMakeupEconomics(form: Data): boolean {
  if (isLegacyMakeupWorkflow(form)) return true;
  const raw = form.makeupApprovalStatus;
  const status = raw === null || raw === undefined ? "" : String(raw).trim().toLowerCase();
  if (status === "rejected") return false;
  if (status === "pending" || status === "approved") {
    const r = form.responses;
    if (!isRecord(r)) return false;
    return responsesHaveRequiredKeys(r);
  }
  return false;
}

// ── Shift session aggregator (shift_session_aggregator.dart) ─────────────────

export type ShiftSessionResult = {
  workedHours: number;
  realPay: number;
  payPaid: number;
  payApproved: number;
  payPending: number;
  hasPunchedTimesheets: boolean;
  hasForm: boolean;
};

const EMPTY_SESSION: ShiftSessionResult = {
  workedHours: 0,
  realPay: 0,
  payPaid: 0,
  payApproved: 0,
  payPending: 0,
  hasPunchedTimesheets: false,
  hasForm: false,
};

export function canonicalShiftIdForGrouping(rawSid: string | null | undefined): string {
  const sid = (rawSid ?? "").trim();
  if (!sid) return "";
  if (sid.startsWith("tpl_tpl_")) return `tpl_${sid.slice(8)}`;
  return sid;
}

/** ShiftSessionAggregator.getShiftIdIndexKeys (set order as Dart's LinkedHashSet). */
export function getShiftIdIndexKeys(rawSid: string | null | undefined): string[] {
  const sid = (rawSid ?? "").trim();
  if (!sid) return [];
  const keys = new Set<string>([sid]);
  let canonical = sid;
  if (sid.startsWith("tpl_tpl_")) canonical = `tpl_${sid.slice(8)}`;
  keys.add(canonical);
  if (sid.startsWith("tpl_tpl_")) keys.add(`tpl_${sid.slice(8)}`);
  else if (sid.startsWith("tpl_")) keys.add(`tpl_tpl_${sid.slice(4)}`);
  return [...keys];
}

const isRejected = (d: Data): boolean => typeof d.status === "string" && d.status.toLowerCase() === "rejected";

const clockIn = (ts: Data): Date | null => toDate(ts.clock_in_time ?? ts.clock_in_timestamp);
const clockOut = (ts: Data): Date | null => toDate(ts.clock_out_time ?? ts.clock_out_timestamp);

function clockIntervalsOverlap(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  const latestStart = aStart.getTime() > bStart.getTime() ? aStart : bStart;
  const earliestEnd = aEnd.getTime() < bEnd.getTime() ? aEnd : bEnd;
  return latestStart.getTime() < earliestEnd.getTime();
}

export function getScheduledHours(shift: Data): number {
  const sStart = toDate(shift.shift_start ?? shift.start);
  const sEnd = toDate(shift.shift_end ?? shift.end);
  if (sStart && sEnd && sEnd.getTime() > sStart.getTime()) return secondsBetween(sStart, sEnd) / 3600;
  const mins = toDouble(shift.duration_minutes, 0);
  if (mins > 0) return mins / 60;
  return toDouble(shift.duration, 0);
}

function parseFormDuration(form: Data): number {
  let reported = toDouble(form.durationHours, -1);
  if (reported >= 0) return reported;
  reported = toDouble(form.reportedHours, -1);
  if (reported >= 0) return reported;
  const responses = form.responses;
  if (isRecord(responses)) {
    for (const key of Object.keys(responses)) {
      const k = key.toLowerCase();
      if (k.includes("duration") || k.includes("hours") || k.includes("time")) {
        const val = toDouble(responses[key], -1);
        if (val >= 0) return val;
      }
    }
  }
  return 0;
}

function storedPay(ts: Data): number {
  const paymentAmount = toDouble(ts.payment_amount, 0);
  if (paymentAmount > 0) return paymentAmount;
  return toDouble(ts.total_pay, 0);
}

const EPOCH = new Date(0);

/** ShiftSessionAggregator.computeSession. */
export function computeSession(shift: Data, timesheets: Data[], forms: Data[]): ShiftSessionResult {
  const scheduledHours = getScheduledHours(shift);
  const shiftRate = toDouble(shift.hourly_rate, 0);
  const shiftStart = toDate(shift.shift_start ?? shift.start);
  const shiftEnd = toDate(shift.shift_end ?? shift.end);

  const valid: Data[] = [];
  for (const ts of timesheets) {
    if (isRejected(ts)) continue;
    const ci = clockIn(ts);
    const co = clockOut(ts);
    if (ci && co && co.getTime() > ci.getTime()) valid.push(ts);
  }

  if (valid.length === 0) {
    const shiftClaimsForm =
      shift.form_completed === true ||
      (shift.form_response_id !== null && shift.form_response_id !== undefined && String(shift.form_response_id) !== "");
    const hasAnyForm = forms.length > 0 || shiftClaimsForm;

    if (isShiftAfterStrictPolicy(shiftStart)) {
      return { ...EMPTY_SESSION, hasForm: hasAnyForm };
    }

    const eligible = forms.filter(formEligibleForFormOnlyMakeupEconomics);
    if (eligible.length === 0 && forms.length > 0) {
      return { ...EMPTY_SESSION, hasForm: true };
    }

    const formDone = eligible.length > 0 || (shiftClaimsForm && forms.length === 0);
    if (formDone) {
      let formHours = 0;
      if (eligible.length > 0) {
        const sorted = [...eligible].sort((a, b) => {
          const ta = toDate(a.submittedAt ?? a.created_at) ?? EPOCH;
          const tb = toDate(b.submittedAt ?? b.created_at) ?? EPOCH;
          return tb.getTime() - ta.getTime();
        });
        formHours = parseFormDuration(sorted[0]);
      } else {
        formHours = toDouble(shift.reported_hours, -1);
        if (formHours < 0) formHours = toDouble(shift.reportedHours, 0);
      }
      if (formHours <= 0) formHours = scheduledHours;
      const cappedHours = Math.min(formHours, scheduledHours);
      const pay = cappedHours * shiftRate;
      return {
        workedHours: cappedHours,
        realPay: pay,
        payPaid: 0,
        payApproved: 0,
        payPending: pay,
        hasPunchedTimesheets: false,
        hasForm: forms.length > 0 || shiftClaimsForm,
      };
    }
    return { ...EMPTY_SESSION };
  }

  valid.sort((a, b) => clockIn(a)!.getTime() - clockIn(b)!.getTime());

  const groups: Data[][] = [];
  for (const ts of valid) {
    const ci = clockIn(ts)!;
    const co = clockOut(ts)!;
    let added = false;
    for (const group of groups) {
      const overlaps = group.some((m) => clockIntervalsOverlap(ci, co, clockIn(m)!, clockOut(m)!));
      if (overlaps) {
        group.push(ts);
        added = true;
        break;
      }
    }
    if (!added) groups.push([ts]);
  }

  let totalWorkedHours = 0;
  let totalPay = 0;
  let payPaid = 0;
  let payApproved = 0;
  let payPending = 0;

  for (const group of groups) {
    let survivor: Data | null = null;
    let survivorWorked = 0;
    for (const ts of group) {
      let effectiveStart = clockIn(ts)!;
      let effectiveEnd = clockOut(ts)!;
      if (shiftStart && effectiveStart.getTime() < shiftStart.getTime()) effectiveStart = shiftStart;
      if (shiftEnd && effectiveEnd.getTime() > shiftEnd.getTime()) effectiveEnd = shiftEnd;
      let worked = 0;
      if (effectiveEnd.getTime() > effectiveStart.getTime()) worked = secondsBetween(effectiveStart, effectiveEnd) / 3600;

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
          const actA = toDate(ts.updated_at ?? ts.created_at) ?? EPOCH;
          const actB = toDate(survivor.updated_at ?? survivor.created_at) ?? EPOCH;
          if (actA.getTime() > actB.getTime()) {
            survivor = ts;
            survivorWorked = worked;
          }
        }
      }
    }

    if (survivor) {
      totalWorkedHours += survivorWorked;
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
  }

  if (totalWorkedHours > scheduledHours && scheduledHours > 0) totalWorkedHours = scheduledHours;

  const maxPay = scheduledHours * shiftRate;
  if (totalPay > maxPay && maxPay > 0) {
    const ratio = maxPay / totalPay;
    payPaid *= ratio;
    payApproved *= ratio;
    payPending *= ratio;
    totalPay = maxPay;
  }

  return {
    workedHours: totalWorkedHours,
    realPay: totalPay,
    payPaid,
    payApproved,
    payPending,
    hasPunchedTimesheets: true,
    hasForm: forms.length > 0 || shift.form_completed === true,
  };
}

/** ShiftSessionAggregator.workedMinutesCeil. */
export function workedMinutesCeil(workedHours: number): number {
  const secs = Math.round(workedHours * 3600);
  if (secs <= 0) return 0;
  return Math.trunc((secs + 59) / 60);
}

// ── Payment summary (teacher_audit_full.dart) ────────────────────────────────

export type CoachAdjustmentLine = {
  id: string;
  type: string;
  amount: number;
  reason: string;
  factorId: string | null;
  createdAt: Date | null;
  createdById: string;
  createdByName: string;
  penaltyReason: string | null;
  penaltyNote: string | null;
};

export type AdvancePayment = { formResponseId: string; amount: number; submittedAt: Date | null };

export type SubjectPayment = {
  subjectName: string;
  hoursTaught: number;
  hourlyRate: number;
  grossAmount: number;
  penalties: number;
  bonuses: number;
  netAmount: number;
};

export type PaymentSummary = {
  paymentsBySubject: Record<string, SubjectPayment>;
  totalGrossPayment: number;
  totalPenalties: number;
  totalBonuses: number;
  totalNetPayment: number;
  adminAdjustment: number;
  adjustmentReason: string;
  adminId: string;
  adjustedAt: Date | null;
  shiftPaymentAdjustments: Record<string, number>;
  coachAdjustmentLines: CoachAdjustmentLine[];
  advancePayments: AdvancePayment[];
  formPenaltyPerMissing: number | null;
  formPenaltyTotal: number | null;
  formPenaltyReason: string | null;
  formPenaltyNote: string | null;
  adjustmentPenaltyReason: string | null;
  adjustmentPenaltyNote: string | null;
};

const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const strOr = (v: unknown, fallback = ""): string => (v === null || v === undefined ? fallback : String(v));
/** Dart `(map['x'] ?? 0).toDouble()`. */
const dbl = (v: unknown): number => (typeof v === "number" ? v : 0);

export function parseCoachLine(map: Data): CoachAdjustmentLine {
  return {
    id: strOr(map.id),
    type: strOr(map.type, "penalty"),
    amount: numOr(map.amount, 0),
    reason: strOr(map.reason),
    factorId: strOrNull(map.factorId),
    createdAt: timestampToDate(map.createdAt),
    createdById: strOr(map.createdById),
    createdByName: strOr(map.createdByName),
    penaltyReason: strOrNull(map.penalty_reason),
    penaltyNote: strOrNull(map.penalty_note),
  };
}

export const isPenaltyLine = (l: CoachAdjustmentLine): boolean => l.type !== "bonus";

export function parsePaymentSummary(map: Data): PaymentSummary {
  const payments = isRecord(map.paymentsBySubject) ? map.paymentsBySubject : {};
  const adjustments = isRecord(map.shiftPaymentAdjustments) ? map.shiftPaymentAdjustments : {};
  const linesRaw = Array.isArray(map.coachAdjustmentLines)
    ? map.coachAdjustmentLines
    : Array.isArray(map.adjustmentLines)
      ? map.adjustmentLines
      : [];
  const advRaw = Array.isArray(map.advancePayments) ? map.advancePayments : [];
  const paymentsBySubject: Record<string, SubjectPayment> = {};
  for (const [k, v] of Object.entries(payments)) {
    const p = isRecord(v) ? v : {};
    paymentsBySubject[k] = {
      subjectName: strOr(p.subjectName),
      hoursTaught: dbl(p.hoursTaught),
      hourlyRate: dbl(p.hourlyRate),
      grossAmount: dbl(p.grossAmount),
      penalties: dbl(p.penalties),
      bonuses: dbl(p.bonuses),
      netAmount: dbl(p.netAmount),
    };
  }
  const shiftPaymentAdjustments: Record<string, number> = {};
  for (const [k, v] of Object.entries(adjustments)) shiftPaymentAdjustments[k] = typeof v === "number" ? v : 0;
  return {
    paymentsBySubject,
    totalGrossPayment: dbl(map.totalGrossPayment),
    totalPenalties: dbl(map.totalPenalties),
    totalBonuses: dbl(map.totalBonuses),
    totalNetPayment: dbl(map.totalNetPayment),
    adminAdjustment: dbl(map.adminAdjustment),
    adjustmentReason: strOr(map.adjustmentReason),
    adminId: strOr(map.adminId),
    adjustedAt: timestampToDate(map.adjustedAt),
    shiftPaymentAdjustments,
    coachAdjustmentLines: linesRaw.filter(isRecord).map(parseCoachLine),
    advancePayments: advRaw.filter(isRecord).map((e) => ({
      formResponseId: strOr(e.formResponseId),
      amount: numOr(e.amount, 0),
      submittedAt: timestampToDate(e.submittedAt),
    })),
    formPenaltyPerMissing: typeof map.formPenaltyPerMissing === "number" ? map.formPenaltyPerMissing : null,
    formPenaltyTotal: typeof map.formPenaltyTotal === "number" ? map.formPenaltyTotal : null,
    formPenaltyReason: strOrNull(map.formPenaltyReason),
    formPenaltyNote: strOrNull(map.formPenaltyNote),
    adjustmentPenaltyReason: strOrNull(map.adjustmentPenaltyReason),
    adjustmentPenaltyNote: strOrNull(map.adjustmentPenaltyNote),
  };
}

/** PaymentSummary.automatedNetBase. */
export const automatedNetBase = (ps: PaymentSummary): number =>
  ps.totalGrossPayment - ps.totalPenalties + ps.totalBonuses + ps.adminAdjustment;

/** Bonus lines add, every other line subtracts (fold order as Dart). */
export const coachLinesDelta = (lines: readonly CoachAdjustmentLine[]): number =>
  lines.reduce((acc, l) => acc + (l.type === "bonus" ? l.amount : -l.amount), 0);

/** PaymentSummary.netWithCoachLines. */
export function netWithCoachLines(ps: PaymentSummary): number {
  let delta = 0;
  for (const l of ps.coachAdjustmentLines) {
    if (l.type === "bonus") delta += l.amount;
    else delta -= l.amount;
  }
  return automatedNetBase(ps) + delta;
}

/** PaymentSummary.totalAdvanceDeduction. */
export const totalAdvanceDeduction = (ps: PaymentSummary): number =>
  ps.advancePayments.reduce((s, a) => s + Math.abs(a.amount), 0);

/** PaymentSummary.netAfterAdvances. */
export const netAfterAdvances = (ps: PaymentSummary): number => netWithCoachLines(ps) - totalAdvanceDeduction(ps);

// ── Class log rows (audit_class_log_row_builder.dart) ────────────────────────

export type ClassLogRow = {
  shiftId: string;
  shiftStart: Date | null;
  subject: string;
  statusRaw: string;
  scheduledHours: number;
  workedHours: number;
  billedHours: number;
  hasForm: boolean;
  formHours: number;
  paymentSource: "Timesheet" | "Form Duration" | "None";
  baseAmount: number;
  manualAdjustment: number;
  finalPayment: number;
  hourlyRate: number;
  theoreticalPay: number;
  lessonCovered: string;
  sessionQuality: string;
};

export type ActivityTotals = {
  totalWorkedFromTs: number;
  totalFormHours: number;
  payFromTs: number;
  payFromForm: number;
  grossBySource: number;
  sumFinalPay: number;
  /** Insertion-ordered like the Dart map: [rate, hours]. */
  rateHoursByRate: Array<[number, number]>;
};

/** The parts of a teacher audit the pay logic reads. */
export type AuditPayInput = {
  detailedShifts: Data[];
  detailedTimesheets: Data[];
  detailedForms: Data[];
  paymentSummary: PaymentSummary | null;
};

/**
 * The audit's own label for a class that shared its hour with another class
 * of the same teacher (lib/core/audit/double_booked_classes.dart). Listed, but
 * neither scheduled nor missed.
 */
export const AUDIT_STATUS_DOUBLE_BOOKED = "doubleBooked";
export const isDoubleBookedStatus = (status: unknown): boolean => status === AUDIT_STATUS_DOUBLE_BOOKED;

function shouldHideRowWithNoPaidActivity(row: ClassLogRow): boolean {
  const eps = 1e-6;
  const s = row.statusRaw.toLowerCase();
  if (s.includes("miss")) return false;
  if (s.includes("cancel")) return false;
  if (isDoubleBookedStatus(row.statusRaw)) return false;
  if (Math.abs(row.finalPayment) > eps) return false;
  if (row.workedHours > eps) return false;
  if (row.formHours > eps) return false;
  if (row.hasForm) return false;
  if (Math.abs(row.baseAmount) > eps) return false;
  return true;
}

const responseText = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

/** AuditClassLogRowBuilder.buildRows. */
export function buildClassLogRows(audit: AuditPayInput): ClassLogRow[] {
  const adjustments = audit.paymentSummary?.shiftPaymentAdjustments ?? {};
  const timesheetsByShift = new Map<string, Data[]>();
  for (const ts of audit.detailedTimesheets) {
    const sid = ts.shift_id ?? ts.shiftId;
    if (sid === null || sid === undefined) continue;
    for (const key of getShiftIdIndexKeys(String(sid))) {
      const list = timesheetsByShift.get(key) ?? [];
      list.push(ts);
      timesheetsByShift.set(key, list);
    }
  }
  const formsByShift = new Map<string, Data[]>();
  for (const form of audit.detailedForms) {
    const sid = form.shiftId;
    if (sid === null || sid === undefined) continue;
    for (const key of getShiftIdIndexKeys(String(sid))) {
      const list = formsByShift.get(key) ?? [];
      list.push(form);
      formsByShift.set(key, list);
    }
  }

  const rows: ClassLogRow[] = [];
  for (const shiftData of audit.detailedShifts) {
    const shiftId = typeof shiftData.id === "string" ? shiftData.id : "";
    if (!shiftId) continue;
    const shiftStart = timestampToDate(shiftData.start) ?? timestampToDate(shiftData.shift_start);
    const status = typeof shiftData.status === "string" ? shiftData.status : "unknown";
    const subject =
      typeof shiftData.subject_display_name === "string"
        ? shiftData.subject_display_name
        : typeof shiftData.subject === "string"
          ? shiftData.subject
          : "N/A";
    const shiftTimesheets = timesheetsByShift.get(shiftId) ?? [];
    const shiftForms = formsByShift.get(shiftId) ?? [];
    const result = computeSession(shiftData, shiftTimesheets, shiftForms);
    const scheduledHours = getScheduledHours(shiftData);
    const hasForm = result.hasForm;
    const paymentSource: ClassLogRow["paymentSource"] = result.hasPunchedTimesheets
      ? "Timesheet"
      : hasForm
        ? "Form Duration"
        : "None";
    const baseAmount = result.realPay;
    const manualAdjustment = adjustments[shiftId] ?? 0;
    const finalPayment = baseAmount + manualAdjustment;
    let hourlyRate = numOr(shiftData.hourly_rate, 0);
    if (hourlyRate <= 0) hourlyRate = numOr(shiftData.hourlyRate, 0);
    const theoreticalPay = result.workedHours * hourlyRate;
    let lessonCovered = "";
    let sessionQuality = "";
    if (shiftForms.length > 0) {
      const responses = shiftForms[0].responses;
      if (isRecord(responses)) {
        lessonCovered = responseText(responses.lessonCovered ?? responses.topic ?? "");
        sessionQuality = responseText(responses.sessionQuality ?? responses.rating ?? "");
      }
    }
    rows.push({
      shiftId,
      shiftStart,
      subject,
      statusRaw: status,
      scheduledHours,
      workedHours: result.hasPunchedTimesheets ? result.workedHours : 0,
      billedHours: result.workedHours,
      hasForm,
      formHours: !result.hasPunchedTimesheets && hasForm ? result.workedHours : 0,
      paymentSource,
      baseAmount,
      manualAdjustment,
      finalPayment,
      hourlyRate,
      theoreticalPay,
      lessonCovered,
      sessionQuality,
    });
  }

  const visible = rows.filter((r) => !shouldHideRowWithNoPaidActivity(r));
  // Dart List.sort is not stable either; equal starts keep build order here.
  return visible
    .map((row, index) => ({ row, index }))
    .sort((a, b) => {
      const sa = a.row.shiftStart;
      const sb = b.row.shiftStart;
      if (!sa && !sb) return a.index - b.index;
      if (!sa) return 1;
      if (!sb) return -1;
      return sa.getTime() - sb.getTime() || a.index - b.index;
    })
    .map((x) => x.row);
}

/** AuditClassLogRowBuilder.computeTotalsFromRows. */
export function computeTotalsFromRows(rows: readonly ClassLogRow[]): ActivityTotals {
  let totalWorkedFromTs = 0;
  let totalFormHours = 0;
  let payFromTs = 0;
  let payFromForm = 0;
  let sumFinalPay = 0;
  const rateHours = new Map<number, number>();
  for (const row of rows) {
    sumFinalPay += row.finalPayment;
    if (row.paymentSource === "Timesheet") {
      totalWorkedFromTs += row.workedHours;
      payFromTs += row.baseAmount;
      if (row.hourlyRate > 0 && row.workedHours > 0) rateHours.set(row.hourlyRate, (rateHours.get(row.hourlyRate) ?? 0) + row.workedHours);
    } else if (row.paymentSource === "Form Duration") {
      totalFormHours += row.formHours;
      payFromForm += row.baseAmount;
      if (row.hourlyRate > 0 && row.formHours > 0) rateHours.set(row.hourlyRate, (rateHours.get(row.hourlyRate) ?? 0) + row.formHours);
    }
  }
  return {
    totalWorkedFromTs,
    totalFormHours,
    payFromTs,
    payFromForm,
    grossBySource: payFromTs + payFromForm,
    sumFinalPay,
    rateHoursByRate: [...rateHours.entries()],
  };
}

export const computeTotals = (audit: AuditPayInput): ActivityTotals => computeTotalsFromRows(buildClassLogRows(audit));

/** AuditClassLogRowBuilder.consistencyWarnings (debug-only in Flutter). */
export function consistencyWarnings(audit: AuditPayInput, epsilon = 0.01): string[] {
  const warnings: string[] = [];
  const totals = computeTotals(audit);
  const ps = audit.paymentSummary;
  if (!ps) return warnings;
  if (Math.abs(totals.grossBySource - ps.totalGrossPayment) > epsilon) {
    warnings.push(`Gross mismatch: rows=${fixed(totals.grossBySource)} vs paymentSummary=${fixed(ps.totalGrossPayment)}`);
  }
  const expectedNet = totals.sumFinalPay + ps.adminAdjustment;
  if (Math.abs(expectedNet - ps.totalNetPayment) > 0.5) {
    warnings.push(`Net mismatch: rows+admin=${fixed(expectedNet)} vs paymentSummary=${fixed(ps.totalNetPayment)}`);
  }
  return warnings;
}

/**
 * What the detail panel's "Payment summary" dialog and the evaluation tab's
 * preview show: gross from the class log rows, then the stored penalties,
 * bonuses, admin adjustment, coach lines and advances.
 */
export type PayFigures = {
  gross: number;
  autoPenalties: number;
  autoBonuses: number;
  adminAdjustment: number;
  coachDelta: number;
  advanceDeduction: number;
  /** Bonuses − penalties + admin adjustment + coach lines (message composer). */
  adjustmentImpact: number;
  net: number;
  hours: { timesheet: number; form: number; total: number };
};

export function payFigures(
  audit: AuditPayInput,
  lines?: readonly CoachAdjustmentLine[],
  advances?: readonly AdvancePayment[],
): PayFigures | null {
  const ps = audit.paymentSummary;
  if (!ps) return null;
  const totals = computeTotals(audit);
  const gross = totals.grossBySource;
  const coachDelta = coachLinesDelta(lines ?? ps.coachAdjustmentLines);
  const advanceDeduction = (advances ?? ps.advancePayments).reduce((acc, a) => acc + Math.abs(a.amount), 0);
  const net = gross - ps.totalPenalties + ps.totalBonuses + ps.adminAdjustment + coachDelta - advanceDeduction;
  return {
    gross,
    autoPenalties: ps.totalPenalties,
    autoBonuses: ps.totalBonuses,
    adminAdjustment: ps.adminAdjustment,
    coachDelta,
    advanceDeduction,
    adjustmentImpact: ps.totalBonuses - ps.totalPenalties + ps.adminAdjustment + coachDelta,
    net,
    hours: {
      timesheet: totals.totalWorkedFromTs,
      form: totals.totalFormHours,
      total: totals.totalWorkedFromTs + totals.totalFormHours,
    },
  };
}

/** Class log "Gross pay" chip: stored gross when there is a payment summary, else rows. */
export const classLogGrossPay = (audit: AuditPayInput): number =>
  audit.paymentSummary ? audit.paymentSummary.totalGrossPayment : computeTotals(audit).grossBySource;

/** Class log "Worked" column: hh:mm:ss, or — when nothing was worked. */
export function hoursToHms(hours: number): string {
  if (hours <= 0) return "—";
  const totalSeconds = Math.round(hours * 3600);
  const h = Math.trunc(totalSeconds / 3600);
  const m = Math.trunc((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

/** Class log "Students" column: third part of "Teacher - Subject - Students" titles. */
export function studentsForShift(detailedShifts: readonly Data[], shiftId: string): string {
  const shift = detailedShifts.find((s) => s.id === shiftId);
  if (!shift) return "—";
  const title = typeof shift.title === "string" ? shift.title : "";
  const parts = title.split(" - ");
  if (parts.length >= 3) return parts[2].trim();
  return title || "—";
}

/** The first timesheet of a shift (by stored shift id, exact match), as the class log reads it. */
export function shiftClockRaw(detailedTimesheets: readonly Data[], shiftId: string, inTime: boolean): Date | string | null {
  const ts = detailedTimesheets.find((t) => t.shift_id === shiftId || t.shiftId === shiftId);
  if (!ts) return null;
  const raw = inTime
    ? (ts.clock_in_timestamp ?? ts.clockIn ?? ts.clock_in_time)
    : (ts.clock_out_timestamp ?? ts.clockOut ?? ts.clock_out_time);
  if (typeof raw === "string") return raw;
  return raw instanceof Date ? raw : timestampToDate(raw);
}
