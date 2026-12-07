/**
 * Admin Timesheet Review (lib/features/time_clock/screens/admin_timesheet_review.dart
 * with its TimesheetAdminRepository, TimesheetReviewController,
 * TimesheetReviewViewModel, TimesheetPaymentService, TimesheetBulkActionsService,
 * TimesheetEntryReviewFlags, timesheet_hh_mm.dart and the screen-preset export)
 * as pure logic, so the Next page shows the same rows, hours and pay and writes
 * the same fields as the Flutter screen. Keep the two in step.
 *
 * Nothing here talks to Firestore; adminTimesheetsData.ts does the reads and
 * writes and passes the sentinels (serverTimestamp / deleteField) in.
 */
import { appSearchMatches } from "./appSearch.ts";
import { dartSort } from "./dartSort.ts";
import { computeSessionWithoutForms, isTimestampLike, timestampMicros } from "./shiftSessionAggregator.ts";

type Data = Record<string, unknown>;
export type T = (en: string, vars?: Record<string, string | number>) => string;

export const TIMESHEET_COLLECTION = "timesheet_entries";
export const USERS_COLLECTION = "users";
export const SHIFT_COLLECTION = "teaching_shifts";
export const SHIFT_ARCHIVE_COLLECTION = "teaching_shifts_archive";
export const AUDIT_COLLECTION = "teacher_audits";

export type TimesheetStatus = "draft" | "pending" | "approved" | "rejected";
export type StatusFilter = "All" | "Pending" | "Approved" | "Rejected" | "Draft";
export const STATUS_FILTERS: readonly StatusFilter[] = ["All", "Pending", "Approved", "Rejected", "Draft"];
export type TimesheetGroup = "teachers" | "leaders";

/** A Firestore Timestamp as the SDK returns it (only what this module reads). */
export type TimestampValue = { seconds: number; nanoseconds: number; toDate: () => Date };

/** TimesheetEntry, with the fields the review screen reads. */
export type TimesheetRow = {
  documentId: string;
  date: string;
  subject: string;
  start: string;
  end: string;
  totalHours: string;
  /** False when total_hours was stored as something other than text: Flutter then prices the hours at 0. */
  totalHoursIsText: boolean;
  description: string;
  status: TimesheetStatus;
  teacherId: string;
  teacherName: string;
  teacherEmail: string;
  teacherPhone: string;
  hourlyRate: number;
  paymentAmount: number | null;
  /** `null` only on grouped rows; the grid shows it as manual. */
  source: string | null;
  shiftTitle: string | null;
  shiftType: string | null;
  scheduledStartMicros: number | null;
  scheduledEndMicros: number | null;
  scheduledDurationMinutes: number | null;
  employeeNotes: string | null;
  managerNotes: string | null;
  clockInTimestamp: TimestampValue | null;
  clockOutTimestamp: TimestampValue | null;
  rejectionReason: string | null;
  isEdited: boolean;
  editApproved: boolean;
  originalData: Data | null;
  previousStatus: string | null;
  editedAt: TimestampValue | null;
  formCompleted: boolean;
  reportedHours: number | null;
  shiftId: string | null;
  isConsolidated: boolean;
  childEntries: TimesheetRow[] | null;
  rawDocumentData: Data | null;
};

/* ------------------------------------------------------------ hh:mm -- */

/** timesheetParseDurationToSeconds: `HH:MM` or `HH:MM:SS`. */
export function parseDurationToSeconds(formatted: string): number {
  const p = formatted.trim().split(":");
  const int = (s: string) => dartIntTryParse(s) ?? 0;
  if (p.length >= 3) return int(p[0]) * 3600 + int(p[1]) * 60 + int(p[2]);
  if (p.length === 2) return int(p[0]) * 3600 + int(p[1]) * 60;
  return 0;
}

/** timesheetParseHhMmToMinutes (floor). */
export const parseHhMmToMinutes = (formatted: string) => Math.trunc(parseDurationToSeconds(formatted) / 60);

const pad2 = (n: number) => String(n).padStart(2, "0");

/** timesheetFormatMinutesAsHhMm. */
export function formatMinutesAsHhMm(totalMinutes: number): string {
  const m = Math.max(0, totalMinutes);
  return `${pad2(Math.trunc(m / 60))}:${pad2(m % 60)}`;
}

/** timesheetFormatSecondsAsHhMmSs. */
export function formatSecondsAsHhMmSs(totalSeconds: number): string {
  const s = Math.max(0, totalSeconds);
  const h = Math.trunc(s / 3600);
  const rem = s % 3600;
  return `${pad2(h)}:${pad2(Math.trunc(rem / 60))}:${pad2(rem % 60)}`;
}

export const sumChildrenSeconds = (values: readonly string[]) => values.reduce((sum, v) => sum + parseDurationToSeconds(v), 0);
export const sumChildrenMinutes = (values: readonly string[]) => Math.trunc(sumChildrenSeconds(values) / 60);

/** Dart int.tryParse (decimal, optional sign, surrounding whitespace allowed). */
function dartIntTryParse(s: string): number | null {
  const t = s.trim();
  if (!/^[+-]?\d+$/.test(t)) return null;
  return parseInt(t, 10);
}

/** Dart double.tryParse for the plain decimal inputs hours fields hold. */
function dartDoubleTryParse(s: string): number | null {
  const t = s.trim();
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(t) && !/^[+-]?(Infinity|NaN)$/.test(t)) return null;
  return Number(t);
}

/* ---------------------------------------------------------- payment -- */

/** TimesheetPaymentService.parseHoursToDecimal. */
export function parseHoursToDecimal(timeString: string): number {
  if (timeString === "" || timeString.trim() === "") return 0;
  const sanitized = timeString.trim().toLowerCase().replace(/(hours|hour|hrs|hr)/g, "").trim();
  if (sanitized === "") return 0;
  if (!sanitized.includes(":")) return dartDoubleTryParse(sanitized) ?? 0;
  const parts = sanitized.split(":");
  if (parts.length < 2) return 0;
  const hours = dartIntTryParse(parts[0].trim()) ?? 0;
  const minutes = dartIntTryParse(parts[1].trim()) ?? 0;
  const seconds = parts.length > 2 ? dartIntTryParse(parts[2].trim()) ?? 0 : 0;
  return hours + minutes / 60 + seconds / 3600;
}

/** TimesheetPaymentService.calculatePayment: a stored amount above zero wins, else hours × rate. */
export function calculatePayment(row: Pick<TimesheetRow, "paymentAmount" | "totalHours" | "hourlyRate"> & { totalHoursIsText?: boolean }): number {
  if (row.paymentAmount !== null && row.paymentAmount > 0) return row.paymentAmount;
  // A non-text total_hours makes Dart's parser throw; the service catches it and returns 0.
  if (row.totalHoursIsText === false) return 0;
  return parseHoursToDecimal(row.totalHours) * row.hourlyRate;
}

/** `$12.50` (toStringAsFixed(2)). */
export const money = (amount: number) => `$${amount.toFixed(2)}`;

/* ------------------------------------------------------------ flags -- */

/** TimesheetEntryReviewFlags.isTimesheetComplete. */
export function isTimesheetComplete(row: Pick<TimesheetRow, "start" | "end" | "totalHours">): boolean {
  const hasStart = row.start !== "" && row.start !== "--";
  const hasEnd = row.end !== "" && row.end !== "--";
  const hasValidHours = row.totalHours !== "" && row.totalHours !== "00:00" && row.totalHours !== "--";
  return hasStart && hasEnd && hasValidHours;
}

/** TimesheetEntryReviewFlags.needsAttention. */
export function needsAttention(row: TimesheetRow): boolean {
  if (row.status !== "pending") return false;
  if (!isTimesheetComplete(row)) return true;
  if (row.source === "clock_in" && !row.formCompleted) return true;
  if (row.isEdited && !row.editApproved) return true;
  return false;
}

/** An unapproved teacher edit (the screen's `isEdited && !editApproved`). */
export const hasPendingEdit = (row: TimesheetRow) => row.isEdited && !row.editApproved;

/** TimesheetEntry.isLeadership: a non-teaching shift_category; grouped rows read their first session. */
export function isLeadership(row: TimesheetRow): boolean {
  const raw = row.rawDocumentData ?? (row.childEntries && row.childEntries.length ? row.childEntries[0].rawDocumentData : null);
  const category = String(raw?.shift_category ?? "").trim().toLowerCase();
  return category !== "" && category !== "teaching";
}

/** TimesheetReviewController._parseStatus. */
export function parseStatus(status: string): TimesheetStatus {
  switch (status.toLowerCase()) {
    case "pending":
      return "pending";
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    default:
      return "draft";
  }
}

/* ------------------------------------------------- reading a document -- */

class Dropped extends Error {}

/**
 * Dart's toString for a value that reached a String field unchecked. The web
 * release build skips implicit casts (`data[k] ?? ''`), so Flutter keeps such
 * a row and shows the value as text; only explicit `as` casts drop a row.
 */
function dartText(value: unknown): string {
  if (isTimestampLike(value)) return `Timestamp(seconds=${value.seconds}, nanoseconds=${value.nanoseconds})`;
  if (value !== null && typeof value === "object") return Array.isArray(value) ? `[${value.map(dartText).join(", ")}]` : `{${Object.entries(value).map(([k, v]) => `${k}: ${dartText(v)}`).join(", ")}}`;
  return String(value);
}

/** `data[k] ?? fallback` assigned to a Dart String field (no check on the web). */
function str(value: unknown, fallback: string): string {
  if (value === null || value === undefined) return fallback;
  return typeof value === "string" ? value : dartText(value);
}

/** `data[k] as String?`. */
function optStr(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return value;
  throw new Dropped();
}

/** `data[k] as num?`. */
function optNum(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return value;
  throw new Dropped();
}

/** `data[k] as int?` on the web, where an int is any integral number. */
function optInt(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === "number" && Number.isInteger(value)) return value;
  throw new Dropped();
}

/** `data[k] as Timestamp?`. */
function optTs(value: unknown): TimestampValue | null {
  if (value === null || value === undefined) return null;
  if (isTimestampLike(value)) return value;
  throw new Dropped();
}

const isPlainMap = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value) && !isTimestampLike(value);

/** `data[k] as Map<String, dynamic>?`. */
function optMap(value: unknown): Data | null {
  if (value === null || value === undefined) return null;
  if (isPlainMap(value)) return value;
  throw new Dropped();
}

const textOf = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** `(shift_id ?? shiftId)?.toString().trim()`, empty → null. */
export function normalizedShiftId(data: Data): string | null {
  const raw = data.shift_id ?? data.shiftId;
  if (raw === null || raw === undefined) return null;
  const id = String(raw).trim();
  return id === "" ? null : id;
}

/** `teacher_id?.toString()` used to look the teacher up. */
export function teacherLookupId(data: Data): string | null {
  const raw = data.teacher_id;
  if (raw === null || raw === undefined) return null;
  const id = String(raw);
  return id === "" ? null : id;
}

type FirstPass = { rate: number; userName: string; needsShift: string | null; scheduledStart: TimestampValue | null; scheduledEnd: TimestampValue | null; duration: number | null; clockIn: TimestampValue | null; clockOut: TimestampValue | null };

/**
 * The part of _createTimesheetEntry that runs before the shift lookup. Throws
 * Dropped where Dart's casts throw (the row is then skipped and its shift is
 * never fetched).
 */
function firstPass(data: Data, user: Data | null | undefined): FirstPass {
  const timesheetRate = optNum(data.hourly_rate);
  const userRate = optNum(user?.hourly_rate);
  const rate = timesheetRate ?? userRate ?? 4.0;
  const userName = `${textOf(user?.first_name ?? "")} ${textOf(user?.last_name ?? "")}`.trim();
  const clockIn = optTs(data.clock_in_timestamp);
  const clockOut = optTs(data.clock_out_timestamp);
  const scheduledStart = optTs(data.scheduled_start);
  const scheduledEnd = optTs(data.scheduled_end);
  const duration = optInt(data.scheduled_duration_minutes);
  const shiftId = normalizedShiftId(data);
  const needsShift = (scheduledStart === null || scheduledEnd === null || duration === null) && shiftId !== null ? shiftId : null;
  return { rate, userName, needsShift, scheduledStart, scheduledEnd, duration, clockIn, clockOut };
}

export type TimesheetDoc = { id: string; data: Data };

/** Teacher ids whose user documents the screen reads. */
export function teacherIdsToRead(docs: readonly TimesheetDoc[]): string[] {
  const ids = new Set<string>();
  for (const d of docs) {
    const id = teacherLookupId(d.data);
    if (id) ids.add(id);
  }
  return [...ids];
}

/** Shift ids the screen looks up: rows missing a scheduled start, end or length. */
export function shiftIdsToRead(docs: readonly TimesheetDoc[], users: ReadonlyMap<string, Data | null>): string[] {
  const ids = new Set<string>();
  for (const d of docs) {
    try {
      const id = teacherLookupId(d.data);
      const pass = firstPass(d.data, id ? users.get(id) : null);
      if (pass.needsShift) ids.add(pass.needsShift);
    } catch (e) {
      if (!(e instanceof Dropped)) throw e;
    }
  }
  return [...ids];
}

const microsOf = (ts: TimestampValue | null) => (ts ? timestampMicros(ts) : null);

function rowFromDoc(doc: TimesheetDoc, user: Data | null | undefined, shifts: ReadonlyMap<string, Data | null>, fetched: Set<string>): TimesheetRow {
  const data = doc.data;
  const pass = firstPass(data, user);
  let scheduledStart = microsOf(pass.scheduledStart);
  let scheduledEnd = microsOf(pass.scheduledEnd);
  let duration = pass.duration;

  if (pass.needsShift) {
    fetched.add(pass.needsShift);
    const shift = shifts.get(pass.needsShift) ?? null;
    try {
      if (shift) {
        if (scheduledStart === null && shift.shift_start !== null && shift.shift_start !== undefined) {
          if (!isTimestampLike(shift.shift_start)) throw new Dropped();
          scheduledStart = timestampMicros(shift.shift_start);
        }
        if (scheduledEnd === null && shift.shift_end !== null && shift.shift_end !== undefined) {
          if (!isTimestampLike(shift.shift_end)) throw new Dropped();
          scheduledEnd = timestampMicros(shift.shift_end);
        }
        if (duration === null && scheduledStart !== null && scheduledEnd !== null) {
          duration = Math.trunc((scheduledEnd - scheduledStart) / 60_000_000);
        }
      }
    } catch (e) {
      // Dart logs and keeps whatever it had already filled in.
      if (!(e instanceof Dropped)) throw e;
    }
  }

  // Every cast Dart's constructor makes; any one failing skips the row.
  const date = str(data.date, "");
  const subject = str(data.student_name, "");
  const start = str(data.start_time, "");
  const end = str(data.end_time, "");
  const totalHours = str(data.total_hours, "00:00");
  const description = str(data.description, "");
  const teacherId = str(data.teacher_id, "");
  for (const key of ["created_at", "submitted_at", "approved_at", "rejected_at"]) optTs(data[key]);
  const rejectionReason = optStr(data.rejection_reason);
  const paymentAmount = optNum(data.payment_amount) ?? optNum(data.total_pay);
  const source = optStr(data.source) ?? "manual";
  const shiftTitle = optStr(data.shift_title);
  const shiftType = optStr(data.shift_type);
  for (const key of ["clock_in_platform", "clock_out_platform", "edited_by", "form_response_id", "form_notes"]) optStr(data[key]);
  const employeeNotes = optStr(data.employee_notes);
  const managerNotes = optStr(data.manager_notes);
  const originalData = optMap(data.original_data);
  const previousStatus = optStr(data.previous_status);
  const editedAt = optTs(data.edited_at);
  const reportedHours = optNum(data.reported_hours);

  return {
    documentId: doc.id,
    date,
    subject,
    start,
    end,
    totalHours,
    totalHoursIsText: data.total_hours === null || data.total_hours === undefined || typeof data.total_hours === "string",
    description,
    status: parseStatus(textOf(data.status ?? "draft")),
    teacherId,
    teacherName: pass.userName,
    teacherEmail: textOf(user?.email ?? user?.["e-mail"] ?? ""),
    teacherPhone: textOf(user?.phone_number ?? user?.phoneNumber ?? user?.mobile_phone ?? user?.mobilePhone ?? user?.phone ?? ""),
    hourlyRate: pass.rate,
    paymentAmount,
    source,
    shiftTitle,
    shiftType,
    scheduledStartMicros: scheduledStart,
    scheduledEndMicros: scheduledEnd,
    scheduledDurationMinutes: duration,
    employeeNotes,
    managerNotes,
    clockInTimestamp: pass.clockIn,
    clockOutTimestamp: pass.clockOut,
    rejectionReason,
    isEdited: data.is_edited === true || (data.edited_at !== null && data.edited_at !== undefined),
    editApproved: data.edit_approved === true,
    originalData,
    previousStatus,
    editedAt,
    formCompleted: data.form_completed === true || (data.form_response_id !== null && data.form_response_id !== undefined),
    reportedHours,
    shiftId: normalizedShiftId(data),
    isConsolidated: false,
    childEntries: null,
    rawDocumentData: data,
  };
}

const compareCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * TimesheetAdminRepository.processTimesheetSnapshot: one row per document,
 * except that documents sharing a shift become one grouped row whose hours and
 * pay come from ShiftSessionAggregator when the shift was looked up, else from
 * the sessions' own hours and stored pay. Newest date string first.
 *
 * [shifts] maps looked-up shift ids to their data (null when no document); a
 * shift counts only if this snapshot looked it up (shiftIdsToRead), as in Dart.
 */
export function buildTimesheetRows(docs: readonly TimesheetDoc[], users: ReadonlyMap<string, Data | null>, shifts: ReadonlyMap<string, Data | null>): TimesheetRow[] {
  const raw: TimesheetRow[] = [];
  const fetched = new Set<string>();
  for (const doc of docs) {
    try {
      const id = teacherLookupId(doc.data);
      raw.push(rowFromDoc(doc, id ? users.get(id) : null, shifts, fetched));
    } catch (e) {
      if (!(e instanceof Dropped)) throw e;
    }
  }

  const grouped = new Map<string, TimesheetRow[]>();
  const list: TimesheetRow[] = [];
  for (const row of raw) {
    if (row.shiftId !== null) {
      const g = grouped.get(row.shiftId);
      if (g) g.push(row);
      else grouped.set(row.shiftId, [row]);
    } else list.push(row);
  }

  for (const [shiftId, entries] of grouped) {
    const byDocId = new Map<string, TimesheetRow>();
    const noDocId: TimesheetRow[] = [];
    for (const e of entries) {
      if (e.documentId === "") noDocId.push(e);
      else byDocId.set(e.documentId, e);
    }
    const merged = [...byDocId.values(), ...noDocId];
    if (merged.length === 1) {
      list.push(merged[0]);
      continue;
    }
    const shiftData = fetched.has(shiftId) ? shifts.get(shiftId) ?? null : null;
    let totalHours = 0;
    let totalPayment = 0;
    if (shiftData) {
      const result = computeSessionWithoutForms(
        shiftData,
        merged.map((e) => e.rawDocumentData ?? {}),
      );
      totalHours = result.workedHours;
      totalPayment = result.realPay;
    } else {
      for (const e of merged) {
        totalPayment += e.paymentAmount ?? 0;
        totalHours += (e.totalHoursIsText ? parseDurationToSeconds(e.totalHours) : 0) / 3600;
      }
    }
    const billableSeconds = Math.round(totalHours * 3600);
    let status: TimesheetStatus = "approved";
    if (merged.some((e) => e.status === "rejected")) status = "rejected";
    if (merged.some((e) => e.status === "draft")) status = "draft";
    if (merged.some((e) => e.status === "pending")) status = "pending";

    dartSort(merged, (a, b) => compareCodeUnits(a.start, b.start));
    const first = merged[0];
    const last = merged[merged.length - 1];
    list.push({
      documentId: `consolidated_${shiftId}`,
      date: first.date,
      subject: `${first.subject} (${merged.length} sessions)`,
      start: first.start,
      end: last.end,
      totalHours: formatSecondsAsHhMmSs(billableSeconds),
      totalHoursIsText: true,
      description: `Consolidated shift with ${merged.length} clock-ins`,
      status,
      teacherId: first.teacherId,
      teacherName: first.teacherName,
      teacherEmail: first.teacherEmail,
      teacherPhone: first.teacherPhone,
      hourlyRate: first.hourlyRate,
      paymentAmount: totalPayment,
      source: null,
      shiftTitle: first.shiftTitle,
      shiftType: null,
      scheduledStartMicros: null,
      scheduledEndMicros: null,
      scheduledDurationMinutes: null,
      employeeNotes: null,
      managerNotes: null,
      clockInTimestamp: null,
      clockOutTimestamp: null,
      rejectionReason: null,
      isEdited: false,
      editApproved: false,
      originalData: null,
      previousStatus: null,
      editedAt: null,
      formCompleted: false,
      reportedHours: null,
      shiftId,
      isConsolidated: true,
      childEntries: merged,
      rawDocumentData: null,
    });
  }

  return dartSort(list, (a, b) => compareCodeUnits(b.date, a.date));
}

/* ------------------------------------------------------------ dates -- */

const SHORT_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const SHORT_WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * TimesheetReviewController.parseEntryDate: intl's lenient DateFormat.parse for
 * 'MMM dd, yyyy', 'EEE MM/dd/yyyy', 'EEE MM/dd', 'MM/dd/yyyy', 'MM/dd',
 * 'yyyy-MM-dd' in that order (trailing text allowed; out-of-range parts roll
 * over like DateTime). Local midnight, or null.
 */
export function parseEntryDate(value: string, now: Date = new Date()): Date | null {
  const month = SHORT_MONTHS.find((m) => value.startsWith(m));
  if (month) {
    const m = /^[A-Za-z]{3} (\d+), (\d+)/.exec(value);
    if (m) return new Date(Number(m[2]), SHORT_MONTHS.indexOf(month), Number(m[1]));
  }
  const weekday = SHORT_WEEKDAYS.find((d) => value.startsWith(d));
  if (weekday) {
    const full = /^[A-Za-z]{3} (\d+)\/(\d+)\/(\d+)/.exec(value);
    if (full) return new Date(Number(full[3]), Number(full[1]) - 1, Number(full[2]));
    const short = /^[A-Za-z]{3} (\d+)\/(\d+)/.exec(value);
    if (short) return withCurrentYear(Number(short[1]), Number(short[2]), now);
  }
  const mdy = /^(\d+)\/(\d+)\/(\d+)/.exec(value);
  if (mdy) return new Date(Number(mdy[3]), Number(mdy[1]) - 1, Number(mdy[2]));
  const md = /^(\d+)\/(\d+)/.exec(value);
  if (md) return withCurrentYear(Number(md[1]), Number(md[2]), now);
  const iso = /^(\d+)-(\d+)-(\d+)/.exec(value);
  if (iso) return new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]));
  return null;
}

/** 'MM/dd' parses into 1970 first (so out-of-range days roll there), then takes this year. */
function withCurrentYear(month: number, day: number, now: Date): Date {
  const parsed = new Date(1970, month - 1, day);
  return new Date(now.getFullYear(), parsed.getMonth(), parsed.getDate());
}

export type DateRange = { start: Date; end: Date };
export type DatePreset = "thisWeek" | "lastWeek" | "thisMonth";
const DAY_MS = 86_400_000;

/** TimesheetReviewController.presetDateRange (Monday weeks; day steps are exact 24 h, as in Dart). */
export function presetDateRange(preset: DatePreset, reference: Date = new Date()): DateRange {
  const today = new Date(reference.getFullYear(), reference.getMonth(), reference.getDate());
  const weekday = today.getDay() === 0 ? 7 : today.getDay();
  const monday = new Date(today.getTime() - (weekday - 1) * DAY_MS);
  if (preset === "thisWeek") return { start: monday, end: new Date(monday.getTime() + 6 * DAY_MS) };
  if (preset === "lastWeek") {
    const lastMonday = new Date(monday.getTime() - 7 * DAY_MS);
    return { start: lastMonday, end: new Date(lastMonday.getTime() + 6 * DAY_MS) };
  }
  return { start: new Date(today.getFullYear(), today.getMonth(), 1), end: new Date(today.getFullYear(), today.getMonth() + 1, 0) };
}

/** A day from the picker / an <input type="date"> value, at local midnight. */
export function dateFromInput(value: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
}

export const dateInputValue = (d: Date) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** DateFormat('MMM dd'). */
export const formatMonDd = (d: Date) => `${SHORT_MONTHS[d.getMonth()]} ${pad2(d.getDate())}`;
/** DateFormat('MMM dd, yyyy'). */
export const formatMonDdYyyy = (d: Date) => `${formatMonDd(d)}, ${d.getFullYear()}`;

/** The toolbar's range label: `Nov 01 – Nov 30, 2026`. */
export const dateRangeSummary = (r: DateRange | null) => (r ? `${formatMonDd(r.start)} – ${formatMonDdYyyy(r.end)}` : "");

/** DateFormat('h:mm a') in local time. */
export function formatHmmA(d: Date): string {
  const h = d.getHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(d.getMinutes())} ${h < 12 ? "AM" : "PM"}`;
}

/** DateFormat('MMM d, yyyy h:mm a'). */
export const formatEditedAt = (d: Date) => `${SHORT_MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${formatHmmA(d)}`;

/** _formatAdminTime(…, 'h:mm a') in UTC. */
export function formatUtcHmmA(d: Date): string {
  const h = d.getUTCHours();
  return `${h % 12 === 0 ? 12 : h % 12}:${pad2(d.getUTCMinutes())} ${h < 12 ? "AM" : "PM"}`;
}

/* ---------------------------------------------------------- filters -- */

export type FilterState = {
  group: TimesheetGroup;
  statusFilter: StatusFilter;
  teacherFilter: string | null;
  dateRange: DateRange | null;
  searchQuery: string;
  editedOnly: boolean;
  needsAttention: boolean;
};

export const INITIAL_FILTERS: FilterState = {
  group: "teachers",
  statusFilter: "Pending",
  teacherFilter: null,
  dateRange: null,
  searchQuery: "",
  editedOnly: false,
  needsAttention: false,
};

/** TimesheetReviewController.inGroup. */
export const inGroup = (rows: readonly TimesheetRow[], group: TimesheetGroup) => rows.filter((r) => isLeadership(r) === (group === "leaders"));

/** TimesheetReviewController.applyFilters. */
export function applyFilters(rows: readonly TimesheetRow[], f: FilterState, parse: (raw: string) => Date | null = (raw) => parseEntryDate(raw)): TimesheetRow[] {
  let out = inGroup(rows, f.group);
  if (f.statusFilter !== "All") {
    const target = parseStatus(f.statusFilter);
    out = out.filter((r) => r.status === target);
  }
  if (f.teacherFilter) {
    const want = f.teacherFilter.toLowerCase();
    out = out.filter((r) => r.teacherName.toLowerCase() === want);
  }
  if (f.dateRange) {
    const after = f.dateRange.start.getTime() - DAY_MS;
    const before = f.dateRange.end.getTime() + DAY_MS;
    out = out.filter((r) => {
      const d = parse(r.date);
      return d !== null && d.getTime() > after && d.getTime() < before;
    });
  }
  const query = f.searchQuery.trim();
  if (query) {
    out = out.filter((r) =>
      appSearchMatches(query, {
        names: [r.teacherName],
        emails: [r.teacherEmail],
        phones: [r.teacherPhone],
        ids: [r.documentId, r.teacherId, r.shiftId ?? ""],
        additionalValues: [r.subject, r.shiftTitle ?? "", r.date],
      }),
    );
  }
  if (f.editedOnly) out = out.filter(hasPendingEdit);
  if (f.needsAttention) out = out.filter(needsAttention);
  return out;
}

/** TimesheetReviewViewModel.groupCounts. */
export function groupCounts(rows: readonly TimesheetRow[]): Record<TimesheetGroup, number> {
  const leaders = rows.filter(isLeadership).length;
  return { teachers: rows.length - leaders, leaders };
}

/** TimesheetReviewViewModel.statusCounts — of the rows loaded for the current status query. */
export function statusCounts(rows: readonly TimesheetRow[], group: TimesheetGroup): Record<StatusFilter, number> {
  const shown = inGroup(rows, group);
  const counts: Record<StatusFilter, number> = { All: shown.length, Pending: 0, Approved: 0, Rejected: 0, Draft: 0 };
  for (const r of shown) {
    if (r.status === "pending") counts.Pending++;
    else if (r.status === "approved") counts.Approved++;
    else if (r.status === "rejected") counts.Rejected++;
    else counts.Draft++;
  }
  return counts;
}

/** TimesheetReviewViewModel.availableTeachersInGroup. */
export function teachersInGroup(rows: readonly TimesheetRow[], group: TimesheetGroup): string[] {
  const names = new Set<string>();
  for (const r of inGroup(rows, group)) if (r.teacherName.trim() !== "") names.add(r.teacherName);
  return dartSort([...names], (a, b) => compareCodeUnits(a.toLowerCase(), b.toLowerCase()));
}

/* -------------------------------------------------------- selection -- */

/** TimesheetBulkActionsService.expandToWritableEntries: grouped rows become their sessions, each document once. */
export function expandToWritableEntries(selected: readonly TimesheetRow[]): TimesheetRow[] {
  const out: TimesheetRow[] = [];
  const seen = new Set<string>();
  const add = (row: TimesheetRow) => {
    if (row.documentId === "" || seen.has(row.documentId)) return;
    seen.add(row.documentId);
    out.push(row);
  };
  for (const row of selected) {
    if (row.isConsolidated && row.childEntries) row.childEntries.forEach(add);
    else add(row);
  }
  return out;
}

/** TimesheetBulkActionsService.reconcileSelectionWithVisibleRows. */
export function reconcileSelection(selection: ReadonlySet<string>, visible: readonly TimesheetRow[]): Set<string> {
  const ids = new Set(visible.map((r) => r.documentId));
  return new Set([...selection].filter((id) => ids.has(id)));
}

/** The selected visible rows, expanded to the documents a bulk action writes. */
export const selectedWritable = (visible: readonly TimesheetRow[], selection: ReadonlySet<string>) => expandToWritableEntries(visible.filter((r) => selection.has(r.documentId)));

export const paymentTotal = (rows: readonly TimesheetRow[]) => rows.reduce((sum, r) => sum + calculatePayment(r), 0);

/** Visible pending row ids (the header checkbox and "Select all pending"). */
export const visiblePendingIds = (visible: readonly TimesheetRow[]) => visible.filter((r) => r.status === "pending" && r.documentId !== "").map((r) => r.documentId);

/** The header checkbox: true (all), false (none) or null (some) of the visible pending rows. */
export function pendingTriState(visible: readonly TimesheetRow[], selection: ReadonlySet<string>): boolean | null {
  const ids = visiblePendingIds(visible);
  if (ids.length === 0) return false;
  const n = ids.filter((id) => selection.has(id)).length;
  if (n === 0) return false;
  if (n === ids.length) return true;
  return null;
}

/* ----------------------------------------------------------- writes -- */

/** serverTimestamp() and deleteField(), passed in so this file stays pure. */
export type Sentinels = { serverTimestamp: () => unknown; deleteField: () => unknown };

/** Single approve, no pending edit (`_approveTimesheet` normal path). */
export function approveUpdate(payment: number, s: Sentinels): Data {
  return { status: "approved", approved_at: s.serverTimestamp(), payment_amount: payment, updated_at: s.serverTimestamp() };
}

/**
 * Approve that also accepts a pending teacher edit (single edited row, and
 * every edited row in a bulk approve). An incomplete row stays pending.
 */
export function approveWithEditUpdate(row: TimesheetRow, payment: number, s: Sentinels): Data {
  const complete = isTimesheetComplete(row);
  return {
    status: complete ? "approved" : "pending",
    approved_at: complete ? s.serverTimestamp() : null,
    payment_amount: payment,
    updated_at: s.serverTimestamp(),
    edit_approved: true,
    edit_approved_at: s.serverTimestamp(),
    is_edited: false,
    original_data: s.deleteField(),
    employee_notes: s.deleteField(),
  };
}

/** One row of a bulk approve (`_bulkApproveTimesheets`). */
export function bulkApproveUpdate(row: TimesheetRow, payment: number, s: Sentinels): Data {
  if (hasPendingEdit(row)) return approveWithEditUpdate(row, payment, s);
  const complete = isTimesheetComplete(row);
  return {
    status: complete ? "approved" : "pending",
    approved_at: complete ? s.serverTimestamp() : null,
    payment_amount: payment,
    updated_at: s.serverTimestamp(),
  };
}

/** Plain rejection (no stored original). */
export function rejectUpdate(reason: string, s: Sentinels): Data {
  return { status: "rejected", rejected_at: s.serverTimestamp(), rejection_reason: reason, updated_at: s.serverTimestamp() };
}

const valueOrNull = (map: Data, key: string) => (map[key] === undefined ? null : map[key]);
const hasKey = (map: Data, key: string) => Object.prototype.hasOwnProperty.call(map, key);

/**
 * TimesheetAdminRepository.buildEditRejectionUpdate: rejecting a teacher's edit
 * restores original_data and the status before the edit. [data] is the
 * document as read just before the write.
 */
export function editRejectionUpdate(data: Data, reason: string, s: Sentinels): Data {
  const original = (data.original_data ?? {}) as Data;
  const out: Data = {
    clock_in_timestamp: valueOrNull(original, "clock_in_timestamp"),
    clock_out_timestamp: valueOrNull(original, "clock_out_timestamp"),
    start_time: valueOrNull(original, "start_time"),
    end_time: valueOrNull(original, "end_time"),
    total_hours: valueOrNull(original, "total_hours"),
    is_edited: false,
    edit_approved: false,
    original_data: s.deleteField(),
    edit_reverted_at: s.serverTimestamp(),
    updated_at: s.serverTimestamp(),
    edit_rejection_reason: reason,
    rejection_reason: s.deleteField(),
    rejected_at: s.deleteField(),
  };
  out.effective_end_timestamp = hasKey(original, "effective_end_timestamp") ? original.effective_end_timestamp : s.deleteField();
  if (hasKey(original, "payment_amount") && original.payment_amount !== null && original.payment_amount !== undefined) out.payment_amount = original.payment_amount;
  if (hasKey(original, "total_pay") && original.total_pay !== null && original.total_pay !== undefined) out.total_pay = original.total_pay;
  out.status = typeof data.previous_status === "string" ? data.previous_status : "pending";
  return out;
}

/** The rejection a document gets as read now: an edit is declined, anything else rejected. */
export function rejectionFor(data: Data | null, reason: string, s: Sentinels): { update: Data; editDeclined: boolean } {
  if (data && data.original_data !== null && data.original_data !== undefined) return { update: editRejectionUpdate(data, reason, s), editDeclined: true };
  return { update: rejectUpdate(reason, s), editDeclined: false };
}

/** `_revertTimesheetEdit`: back to the original times, the row keeps its status. */
export function revertUpdate(original: Data, s: Sentinels): Data {
  const out: Data = {
    clock_in_timestamp: valueOrNull(original, "clock_in_timestamp"),
    clock_out_timestamp: valueOrNull(original, "clock_out_timestamp"),
    start_time: valueOrNull(original, "start_time"),
    end_time: valueOrNull(original, "end_time"),
    total_hours: valueOrNull(original, "total_hours"),
    is_edited: false,
    edit_approved: false,
    original_data: s.deleteField(),
    edit_reverted_at: s.serverTimestamp(),
    updated_at: s.serverTimestamp(),
  };
  if (hasKey(original, "payment_amount") && original.payment_amount !== null && original.payment_amount !== undefined) out.payment_amount = original.payment_amount;
  if (hasKey(original, "total_pay") && original.total_pay !== null && original.total_pay !== undefined) out.total_pay = original.total_pay;
  if (hasKey(original, "effective_end_timestamp")) out.effective_end_timestamp = original.effective_end_timestamp;
  return out;
}

/** Firestore's batch limit headroom used by the bulk reject (commit every 400). */
export const REJECT_BATCH_SIZE = 400;

/* ---------------------------------------------------- edit compare -- */

/** Original vs current values for the edit dialogs ("Clock In (UTC)" etc.). */
export function originalTimes(original: Data, utc: boolean): { start: string; end: string; hours: string } {
  const text = (v: unknown) => (typeof v === "string" ? v : v === null || v === undefined ? "N/A" : String(v));
  let start = text(original.start_time);
  let end = text(original.end_time);
  const hours = text(original.total_hours);
  const fmt = (ts: unknown) => {
    if (!isTimestampLike(ts)) return null;
    const d = ts.toDate();
    return utc ? `${formatUtcHmmA(d)} (UTC)` : formatHmmA(d);
  };
  start = fmt(original.clock_in_timestamp) ?? start;
  end = fmt(original.clock_out_timestamp) ?? end;
  return { start, end, hours };
}

/** `_formatEditedTime`: the row's clock timestamp in UTC, else its stored time string. */
export function editedTimeUtc(row: TimesheetRow, which: "start" | "end", now: Date = new Date()): string {
  const ts = which === "start" ? row.clockInTimestamp : row.clockOutTimestamp;
  const text = which === "start" ? row.start : row.end;
  if (ts) return `${formatUtcHmmA(ts.toDate())} (UTC)`;
  if (text !== "" && text !== "N/A") {
    const m = /^(\d+):(\d+) (AM|PM)/.exec(text);
    if (!m) return text;
    let h = Number(m[1]) % 12;
    if (m[3] === "PM") h += 12;
    const local = new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, Number(m[2]));
    return `${formatUtcHmmA(local)} (UTC)`;
  }
  return text;
}

/* ----------------------------------------------------- audit column -- */

/**
 * The month whose teacher_audits.totalWorkedHours the grid shows: the date
 * filter's start, else the first shown row's date, else the first loaded row's,
 * else today.
 */
export function auditYearMonth(f: FilterState, visible: readonly TimesheetRow[], all: readonly TimesheetRow[], now: Date = new Date()): string {
  let anchor: Date;
  if (f.dateRange) anchor = f.dateRange.start;
  else if (visible.length) anchor = parseEntryDate(visible[0].date, now) ?? now;
  else if (all.length) anchor = parseEntryDate(all[0].date, now) ?? now;
  else anchor = now;
  return `${anchor.getFullYear()}-${pad2(anchor.getMonth() + 1)}`;
}

/** The teacher id behind the teacher filter (first loaded row with that name). */
export function teacherIdForName(all: readonly TimesheetRow[], name: string | null): string | null {
  const want = name?.trim();
  if (!want) return null;
  const row = all.find((r) => r.teacherName.toLowerCase() === want.toLowerCase());
  return row && row.teacherId !== "" ? row.teacherId : null;
}

/** TeacherAuditFull.totalWorkedHours shown with two decimals; '—' when there is no audit. */
export function auditHoursText(data: Data | null): string {
  if (!data) return "—";
  const v = data.totalWorkedHours ?? 0;
  return typeof v === "number" ? v.toFixed(2) : "—";
}

/* ----------------------------------------------------------- labels -- */

export const STATUS_LABEL: Record<TimesheetStatus, string> = { approved: "Approved", rejected: "Rejected", pending: "Pending", draft: "Draft" };

/** The grid's source pill. */
export const sourceLabel = (row: TimesheetRow) => ((row.source ?? "manual") === "clock_in" ? "Clock In" : "Unclocked");

/** TimesheetAdminPreviewText.build: the hover card for a row. */
export function previewText(row: TimesheetRow, t: T): string {
  const lines: string[] = [];
  lines.push(`${row.teacherName} · ${row.subject}`);
  lines.push(row.date);
  if (row.shiftTitle && row.shiftTitle.trim() !== "") lines.push(`${t("Shift Details")}: ${row.shiftTitle}`);
  if (row.shiftId && row.shiftId.trim() !== "") lines.push(`ID: ${row.shiftId}`);
  lines.push(`${t("Clock In Time")}: ${row.start}`);
  lines.push(`${t("Clock Out Time")}: ${row.end}`);
  lines.push(t("Total Hours: {hours}", { hours: row.totalHours }));
  if (row.scheduledStartMicros !== null || row.scheduledEndMicros !== null) {
    const a = row.scheduledStartMicros !== null ? formatHmmA(new Date(Math.floor(row.scheduledStartMicros / 1000))) : "—";
    const b = row.scheduledEndMicros !== null ? formatHmmA(new Date(Math.floor(row.scheduledEndMicros / 1000))) : "—";
    lines.push(`${t("Scheduled")}: ${a} — ${b}`);
  }
  if (row.scheduledDurationMinutes !== null && row.scheduledDurationMinutes > 0) {
    lines.push(`${t("Duration")}: ${(row.scheduledDurationMinutes / 60).toFixed(2)} ${t("hours")}`);
  }
  lines.push(`${t("Status")}: ${t(STATUS_LABEL[row.status])}`);
  lines.push(`${t("Source")}: ${row.source ?? "manual"} · ${t("Form completed")}: ${row.formCompleted ? t("Yes") : t("No")}`);
  if (row.reportedHours !== null) lines.push(`${t("Payment Calculation")}: ${dartNumText(row.reportedHours)} h`);
  if (row.isEdited) lines.push(`${t("Timesheet was edited")} (${row.editApproved ? t("Approved") : t("Pending")})`);
  if (row.employeeNotes && row.employeeNotes.trim() !== "") lines.push(`${t("Employee notes")}: ${row.employeeNotes}`);
  if (row.managerNotes && row.managerNotes.trim() !== "") lines.push(`${t("Manager notes")}: ${row.managerNotes}`);
  if (needsAttention(row)) lines.push(`• ${t("Needs attention")}`);
  if (!isTimesheetComplete(row)) lines.push(`• ${t("Missing clock-out or valid hours")}`);
  return lines.join("\n").trimEnd();
}

/** Dart's num.toString for the double fields shown as-is (1.0 → "1.0"). */
function dartNumText(n: number): string {
  return Number.isInteger(n) ? `${n}.0` : String(n);
}

/* ----------------------------------------------------------- export -- */

/** The seven grid columns (TimesheetExportColumnPreset.screen). */
export const EXPORT_HEADERS = ["Teacher name", "Date", "Student / subject", "Hours", "Total pay", "Source", "Status"] as const;

/** TimesheetExportBuilder.build(screen preset): rows by teacher name, then date. */
export function exportRows(rows: readonly TimesheetRow[], t: T, now: Date = new Date()): string[][] {
  const dated = rows.map((r) => ({ r, d: parseEntryDate(r.date, now) ?? now }));
  dartSort(dated, (a, b) => compareCodeUnits(a.r.teacherName, b.r.teacherName) || a.d.getTime() - b.d.getTime());
  return dated.map(({ r, d }) => [
    r.teacherName,
    dateInputValue(d),
    r.subject,
    r.totalHours,
    calculatePayment(r).toFixed(2),
    r.source ?? "manual",
    t(STATUS_LABEL[r.status]),
  ]);
}

/** `_exportFileBaseName`. */
export function exportFileBase(f: FilterState, now: Date = new Date()): string {
  let name = "timesheet_export";
  if (f.dateRange) name += `_${dateInputValue(f.dateRange.start)}_to_${dateInputValue(f.dateRange.end)}`;
  else name += `_${f.statusFilter.toLowerCase()}`;
  return `${name}_${dateInputValue(now)}`;
}

/** ListToCsvConverter defaults: comma, CRLF, quotes only when needed. */
export function toCsv(headers: readonly string[], rows: readonly (readonly string[])[]): string {
  const cell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  return [headers, ...rows].map((r) => r.map(cell).join(",")).join("\r\n");
}
