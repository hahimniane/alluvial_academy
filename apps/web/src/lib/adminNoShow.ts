/**
 * Class Presence (lib/features/no_show/screens/no_show_alerts_screen.dart, its
 * NoShowService, ReviewDialog and the admin ConnectionOverviewCard) as pure
 * logic, so the Next page lists, filters, measures and reviews exactly what the
 * Flutter screen does. Keep the two in step.
 */
import { appSearchMatches } from "./appSearch.ts";
import { describeStudents, formatDuration } from "./presenceReport.ts";

type Data = Record<string, unknown>;
export type T = (en: string, vars?: Record<string, string | number>) => string;

export const MANUAL_COLLECTION = "no_show_reports";
export const ALERT_COLLECTION = "class_attendance_alerts";
export const SESSION_COLLECTION = "livekit_sessions";
export const SHIFT_COLLECTION = "teaching_shifts";
export const SHIFT_ARCHIVE_COLLECTION = "teaching_shifts_archive";
export const LATEST_LIMIT = 120;
export const HISTORY_LIMIT = 500;

// --- Dart-style value readers ------------------------------------------------

/** `(v ?? '').toString().trim()`. */
export const cleanString = (value: unknown): string => (value === null || value === undefined ? "" : String(value).trim());

const optionalString = (value: unknown): string | null => {
  const clean = cleanString(value);
  return clean ? clean : null;
};

/** `v?.toString()`: null stays null, nothing is trimmed. */
const nullableString = (value: unknown): string | null => (value === null || value === undefined ? null : String(value));

/** NoShowReport._toDate: Timestamp, Date or a parseable non-empty string. */
export function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === "string" && value) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/** NoShowReport._toInt: numbers round, strings must be whole numbers. */
export function toInt(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return Math.round(value);
  if (typeof value === "string" && /^[+-]?\d+$/.test(value.trim()) && value.trim() === value) return parseInt(value, 10);
  return null;
}

/** NoShowReport._toStringList: non-empty `toString()`s, untrimmed. */
const toStringList = (value: unknown): string[] =>
  Array.isArray(value) ? value.map((e) => (e === null || e === undefined ? "" : String(e))).filter((s) => s !== "") : [];

/** NoShowService._stringList: trimmed, non-empty. */
const trimmedList = (value: unknown): string[] => (Array.isArray(value) ? value.map(cleanString).filter((s) => s !== "") : []);

const firstStringList = (values: unknown[]): string[] => {
  for (const value of values) {
    const list = toStringList(value);
    if (list.length) return list;
  }
  return [];
};

const firstNonEmpty = (values: (string | null | undefined)[]): string => {
  for (const value of values) {
    const clean = cleanString(value);
    if (clean) return clean;
  }
  return "";
};

/** Dart `Duration.inMinutes` / `inSeconds`: truncated towards zero. */
const minutesBetween = (later: Date, earlier: Date) => Math.trunc((later.getTime() - earlier.getTime()) / 60000);
const secondsBetween = (later: Date, earlier: Date) => Math.trunc((later.getTime() - earlier.getTime()) / 1000);

// --- Model ------------------------------------------------------------------

export type Presence = {
  role: "teacher" | "student";
  name: string;
  userId: string | null;
  firstJoinedAt: Date | null;
  lastLeftAt: Date | null;
  joinOffsetMinutes: number | null;
  totalPresentMinutes: number;
  joinCount: number;
};

export const presenceJoined = (p: Presence) => p.firstJoinedAt !== null || p.totalPresentMinutes > 0 || p.joinCount > 0;
export const presenceJoinedLate = (p: Presence) => presenceJoined(p) && p.joinOffsetMinutes !== null && p.joinOffsetMinutes > 0;

export type NoShowReport = {
  id: string;
  sourceCollection: string;
  shiftId: string;
  shiftName: string;
  isTeacherNoShow: boolean;
  isStudentNoShow: boolean;
  reportedBy: string;
  reporterName: string;
  reporterRole: string | null;
  teacherId: string | null;
  teacherName: string;
  studentNames: string[];
  occurredAt: Date | null;
  createdAt: Date | null;
  shiftStart: Date | null;
  shiftEnd: Date | null;
  detectedAfterMinutes: number | null;
  status: string;
  hasDiagnostics: boolean;
  reviewedBy: string | null;
  reviewedByName: string | null;
  reviewedByEmail: string | null;
  reviewedAt: Date | null;
  reviewActions: string[];
  reviewActionLabels: string[];
  reviewNote: string | null;
  teacherPresence: Presence | null;
  studentPresences: Presence[];
};

export const isReviewed = (r: NoShowReport) => r.status.toLowerCase() === "reviewed";
export const reviewKey = (r: NoShowReport) => `${r.sourceCollection}/${r.id}`;
export const reportWhen = (r: NoShowReport) => r.occurredAt ?? r.createdAt;
export const teacherKey = (r: NoShowReport) => (r.teacherId ? r.teacherId : r.teacherName);
export const relevantPresences = (r: NoShowReport): Presence[] => [
  ...(r.isTeacherNoShow && r.teacherPresence ? [r.teacherPresence] : []),
  ...(r.isStudentNoShow ? r.studentPresences : []),
];

const classTeacherName = (className: string): string => className.split(" - ").map((p) => p.trim())[0] ?? "";

const classStudentNames = (className: string): string[] => {
  const parts = className.split(" - ").map((p) => p.trim());
  if (parts.length < 3) return [];
  return parts
    .slice(2)
    .join(" - ")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s !== "");
};

const reviewFields = (data: Data) => ({
  reviewedBy: optionalString(data.reviewed_by) ?? nullableString(data.reviewedBy),
  reviewedByName: optionalString(data.reviewed_by_name) ?? optionalString(data.reviewedByName),
  reviewedByEmail: optionalString(data.reviewed_by_email) ?? optionalString(data.reviewedByEmail),
  reviewActions: firstStringList([data.review_actions, data.reviewActions]),
  reviewActionLabels: firstStringList([data.review_action_labels, data.reviewActionLabels]),
  reviewNote: optionalString(data.review_note) ?? optionalString(data.reviewNote),
});

/** NoShowReport.fromMap: a report from `no_show_reports`. */
export function reportFromManual(id: string, data: Data): NoShowReport {
  const isTeacherNoShow = data.isTeacherNoShow === true;
  const isStudentNoShow = data.isStudentNoShow === true || !isTeacherNoShow;
  return {
    id,
    sourceCollection: cleanString(data.sourceCollection) || MANUAL_COLLECTION,
    shiftId: cleanString(data.shiftId),
    shiftName: cleanString(data.shiftName) || "Unknown Class",
    isTeacherNoShow,
    isStudentNoShow,
    reportedBy: cleanString(data.reportedBy),
    reporterName: cleanString(data.reporterName),
    reporterRole: nullableString(data.reporterRole),
    teacherId: nullableString(data.teacherId),
    teacherName: cleanString(data.teacherName),
    studentNames: toStringList(data.studentNames),
    occurredAt: toDate(data.timestamp),
    createdAt: toDate(data.createdAt),
    shiftStart: toDate(data.shiftStart) ?? toDate(data.shift_start),
    shiftEnd: toDate(data.shiftEnd) ?? toDate(data.shift_end),
    detectedAfterMinutes: toInt(data.minutesSinceStart) ?? toInt(data.minutes_since_start),
    status: cleanString(data.status) || "pending",
    hasDiagnostics: data.hasDiagnostics === true,
    ...reviewFields(data),
    reviewedAt: toDate(data.reviewed_at) ?? toDate(data.reviewedAt),
    teacherPresence: null,
    studentPresences: [],
  };
}

/** NoShowReport.fromAttendanceAlertMap: a scheduled alert from `class_attendance_alerts`. */
export function reportFromAlert(id: string, data: Data): NoShowReport {
  const missing = cleanString(data.missing).toLowerCase();
  const className = cleanString(data.class_name) || cleanString(data.className);
  const reviewedAt = toDate(data.reviewed_at) ?? toDate(data.reviewedAt);
  const reviewed = cleanString(data.status).toLowerCase() === "reviewed" || reviewedAt !== null;
  const studentNames = toStringList(data.student_names);
  return {
    id,
    sourceCollection: ALERT_COLLECTION,
    shiftId: cleanString(data.shift_id) || cleanString(data.shiftId),
    shiftName: className || "Unknown Class",
    isTeacherNoShow: missing === "teacher" || missing === "both",
    isStudentNoShow: missing === "students" || missing === "student" || missing === "both",
    reportedBy: "",
    reporterName: "",
    reporterRole: "system",
    teacherId: cleanString(data.teacher_id) || nullableString(data.teacherId),
    teacherName: cleanString(data.teacher_name) || classTeacherName(className),
    studentNames: studentNames.length ? studentNames : classStudentNames(className),
    occurredAt: toDate(data.first_detected_at) ?? toDate(data.last_alert_at) ?? toDate(data.updated_at),
    createdAt: toDate(data.updated_at),
    shiftStart: null,
    shiftEnd: null,
    detectedAfterMinutes: toInt(data.minutes_since_start) ?? toInt(data.minutesSinceStart),
    status: reviewed ? "reviewed" : "pending",
    hasDiagnostics: false,
    ...reviewFields(data),
    reviewedAt,
    teacherPresence: null,
    studentPresences: [],
  };
}

/** Newest first; reports with no date sink to the bottom. Stable, as Dart's merge sort. */
export function sortByWhenDesc(reports: NoShowReport[]): NoShowReport[] {
  return [...reports].sort((a, b) => {
    const aw = reportWhen(a);
    const bw = reportWhen(b);
    if (!aw && !bw) return 0;
    if (!aw) return 1;
    if (!bw) return -1;
    return bw.getTime() - aw.getTime();
  });
}

/** fetchReports / fetchReportsBetween: both collections merged, sorted, optionally capped. */
export function mergeReports(manual: NoShowReport[], alerts: NoShowReport[], cap?: number): NoShowReport[] {
  const sorted = sortByWhenDesc([...manual, ...alerts]);
  return cap === undefined ? sorted : sorted.slice(0, cap);
}

// --- Enrichment -------------------------------------------------------------

type Participant = { id: string; name: string };
export type ShiftMeta = { teacher: Participant; students: Participant[]; shiftStart: Date | null; shiftEnd: Date | null };

/** NoShowService._shiftMetaFromMap. */
export function shiftMetaFromMap(data: Data): ShiftMeta {
  const ids = trimmedList(data.student_ids).length ? trimmedList(data.student_ids) : trimmedList(data.studentIds);
  const names = trimmedList(data.student_names).length ? trimmedList(data.student_names) : trimmedList(data.studentNames);
  const count = Math.max(ids.length, names.length);
  const students: Participant[] = [];
  for (let i = 0; i < count; i++) {
    const id = ids[i] ?? "";
    const name = names[i] ?? "";
    if (!id && !name) continue;
    students.push({ id, name });
  }
  return {
    teacher: { id: cleanString(data.teacher_id) || cleanString(data.teacherId), name: cleanString(data.teacher_name) || cleanString(data.teacherName) },
    students,
    shiftStart: toDate(data.shift_start) ?? toDate(data.shiftStart),
    shiftEnd: toDate(data.shift_end) ?? toDate(data.shiftEnd),
  };
}

/** The shift id a session belongs to, or "" to skip it. */
export const sessionShiftId = (session: Data): string => cleanString(session.shift_id) || cleanString(session.shiftId);

type RawWindow = { joinAt: Date; leaveAt: Date | null };
type Window = { start: Date; end: Date };

/** NoShowService._rawWindowsForSession. */
export function rawWindowsForSession(session: Data): RawWindow[] {
  const sessionLeftAt = toDate(session.left_at) ?? toDate(session.leftAt);
  const raw = session.presence_windows;
  if (Array.isArray(raw) && raw.length > 0) {
    const windows: RawWindow[] = [];
    for (const item of raw) {
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const w = item as Data;
      const joinAt = toDate(w.join_at) ?? toDate(w.joinAt);
      if (!joinAt) continue;
      let leaveAt = toDate(w.leave_at) ?? toDate(w.leaveAt);
      if (!leaveAt || !(leaveAt.getTime() > joinAt.getTime())) {
        leaveAt = sessionLeftAt && sessionLeftAt.getTime() > joinAt.getTime() ? sessionLeftAt : null;
      }
      windows.push({ joinAt, leaveAt });
    }
    return windows;
  }
  const joinedAt = toDate(session.joined_at) ?? toDate(session.joinedAt);
  if (!joinedAt) return [];
  const leftAt = sessionLeftAt && sessionLeftAt.getTime() > joinedAt.getTime() ? sessionLeftAt : null;
  return [{ joinAt: joinedAt, leaveAt: leftAt }];
}

/** NoShowService._clipWindow: an open window runs to now; clipped to the class. */
export function clipWindow(window: RawWindow, shiftStart: Date | null, shiftEnd: Date | null, now: Date): Window | null {
  let start = window.joinAt;
  let end = window.leaveAt ?? now;
  if (shiftStart && start.getTime() < shiftStart.getTime()) start = shiftStart;
  if (shiftEnd && end.getTime() > shiftEnd.getTime()) end = shiftEnd;
  if (!(end.getTime() > start.getTime())) return null;
  return { start, end };
}

/** NoShowService._mergedWindows: touching or overlapping windows count once. */
export function mergedWindows(windows: Window[]): Window[] {
  if (windows.length < 2) return windows;
  const sorted = [...windows].sort((a, b) => a.start.getTime() - b.start.getTime());
  const merged: Window[] = [];
  let current = sorted[0];
  for (const next of sorted.slice(1)) {
    if (!(next.start.getTime() > current.end.getTime())) {
      if (next.end.getTime() > current.end.getTime()) current = { start: current.start, end: next.end };
    } else {
      merged.push(current);
      current = next;
    }
  }
  merged.push(current);
  return merged;
}

/** NoShowService._presenceForParticipant. */
export function presenceForParticipant(
  role: "teacher" | "student",
  participant: Participant,
  sessions: Data[],
  shiftStart: Date | null,
  shiftEnd: Date | null,
  now: Date,
): Presence {
  const matching = sessions.filter((session) => {
    const userId = cleanString(session.user_id) || cleanString(session.userId);
    if (participant.id) return userId === participant.id;
    const sessionRole = cleanString(session.role).toLowerCase();
    if (role === "teacher") return sessionRole === "teacher";
    return sessionRole === "student" || sessionRole === "participant";
  });

  const raw: RawWindow[] = [];
  let joinCount = 0;
  for (const session of matching) {
    const windows = rawWindowsForSession(session);
    raw.push(...windows);
    joinCount += toInt(session.join_count) ?? windows.length;
  }
  raw.sort((a, b) => a.joinAt.getTime() - b.joinAt.getTime());

  const firstJoinedAt = raw.length ? raw[0].joinAt : null;
  let lastLeftAt: Date | null = null;
  for (const w of raw) {
    if (w.leaveAt && (!lastLeftAt || w.leaveAt.getTime() > lastLeftAt.getTime())) lastLeftAt = w.leaveAt;
  }
  const clipped = raw.map((w) => clipWindow(w, shiftStart, shiftEnd, now)).filter((w): w is Window => w !== null);
  const totalSeconds = mergedWindows(clipped).reduce((total, w) => total + secondsBetween(w.end, w.start), 0);
  const totalMinutes = totalSeconds <= 0 ? 0 : Math.ceil(totalSeconds / 60);

  return {
    role,
    name: participant.name,
    userId: participant.id ? participant.id : null,
    firstJoinedAt,
    lastLeftAt,
    joinOffsetMinutes: !firstJoinedAt || !shiftStart ? null : minutesBetween(firstJoinedAt, shiftStart),
    totalPresentMinutes: totalMinutes,
    joinCount,
  };
}

/** NoShowService._minutesAfterStart: never negative. */
export function minutesAfterStart(detectedAt: Date | null, shiftStart: Date | null): number | null {
  if (!detectedAt || !shiftStart) return null;
  const minutes = minutesBetween(detectedAt, shiftStart);
  return minutes < 0 ? 0 : minutes;
}

/** NoShowService._enrichReport: class times, who was due, and when each of them was really there. */
export function enrichReport(report: NoShowReport, meta: ShiftMeta | undefined, sessions: Data[], now: Date): NoShowReport {
  const shiftStart = meta?.shiftStart ?? report.shiftStart;
  const shiftEnd = meta?.shiftEnd ?? report.shiftEnd;
  const detectedAfterMinutes = report.detectedAfterMinutes ?? minutesAfterStart(reportWhen(report), shiftStart);
  const teacher: Participant = {
    // `meta?.teacher.id ?? report.teacherId ?? ''`: a shift with no teacher id keeps that empty id.
    id: meta ? meta.teacher.id : report.teacherId ?? "",
    name: firstNonEmpty([meta?.teacher.name, report.teacherName, report.shiftName.split(" - ")[0]]),
  };
  const students: Participant[] = meta && meta.students.length ? meta.students : report.studentNames.map((name) => ({ id: "", name }));
  return {
    ...report,
    shiftStart,
    shiftEnd,
    detectedAfterMinutes,
    teacherPresence:
      teacher.name || teacher.id ? presenceForParticipant("teacher", teacher, sessions, shiftStart, shiftEnd, now) : report.teacherPresence,
    studentPresences: students.map((s) => presenceForParticipant("student", s, sessions, shiftStart, shiftEnd, now)),
  };
}

/** Shift ids worth looking up: non-blank, each once, in first-seen order. */
export const shiftIdsOf = (reports: NoShowReport[]): string[] => [...new Set(reports.map((r) => r.shiftId).filter((id) => id.trim() !== ""))];

export function chunks<V>(values: V[], size: number): V[][] {
  const out: V[][] = [];
  for (let i = 0; i < values.length; i += size) out.push(values.slice(i, i + size));
  return out;
}

/** _mergeReportDetails: the base row keeps its own fields and review, and takes the measured detail. */
export function mergeReportDetails(base: NoShowReport, detail: NoShowReport): NoShowReport {
  return {
    ...base,
    shiftStart: detail.shiftStart ?? base.shiftStart,
    shiftEnd: detail.shiftEnd ?? base.shiftEnd,
    detectedAfterMinutes: detail.detectedAfterMinutes ?? base.detectedAfterMinutes,
    teacherPresence: detail.teacherPresence ?? base.teacherPresence,
    studentPresences: detail.studentPresences,
  };
}

/**
 * _mergeHistoryReport: the 500-row history replaces the first 120, keeping any
 * detail already measured and a review made here that the history read missed.
 */
export function mergeHistoryReport(base: NoShowReport, current: NoShowReport | undefined): NoShowReport {
  if (!current) return base;
  let merged = mergeReportDetails(base, current);
  const preserve = current.reviewedAt !== null && (base.reviewedAt === null || current.reviewedAt.getTime() > base.reviewedAt.getTime());
  if (preserve) {
    merged = {
      ...merged,
      status: current.status,
      reviewedBy: current.reviewedBy ?? merged.reviewedBy,
      reviewedByName: current.reviewedByName ?? merged.reviewedByName,
      reviewedByEmail: current.reviewedByEmail ?? merged.reviewedByEmail,
      reviewedAt: current.reviewedAt,
      reviewActions: current.reviewActions,
      reviewActionLabels: current.reviewActionLabels,
      reviewNote: current.reviewNote ?? merged.reviewNote,
    };
  }
  return merged;
}

export function mergeHistory(history: NoShowReport[], current: NoShowReport[]): NoShowReport[] {
  const byKey = new Map(current.map((r) => [reviewKey(r), r]));
  return history.map((r) => mergeHistoryReport(r, byKey.get(reviewKey(r))));
}

export function applyEnrichment(current: NoShowReport[], enriched: NoShowReport[]): NoShowReport[] {
  const byKey = new Map(enriched.map((r) => [reviewKey(r), r]));
  return current.map((r) => {
    const detail = byKey.get(reviewKey(r));
    return detail ? mergeReportDetails(r, detail) : r;
  });
}

// --- Patterns ---------------------------------------------------------------

export type TeacherPattern = { teacherKey: string; teacherName: string; total: number; teacherNoShows: number; studentNoShows: number; pending: number };

/** NoShowService.computeTeacherPatterns: by teacher, most teacher no-shows first, then most alerts. */
export function computeTeacherPatterns(reports: NoShowReport[]): TeacherPattern[] {
  const byTeacher = new Map<string, NoShowReport[]>();
  for (const r of reports) {
    const key = teacherKey(r);
    if (!key) continue;
    const list = byTeacher.get(key);
    if (list) list.push(r);
    else byTeacher.set(key, [r]);
  }
  const patterns = [...byTeacher.entries()].map(([key, rs]) => ({
    teacherKey: key,
    teacherName: rs.map((r) => r.teacherName).find((n) => n !== "") ?? key,
    total: rs.length,
    teacherNoShows: rs.filter((r) => r.isTeacherNoShow).length,
    studentNoShows: rs.filter((r) => r.isStudentNoShow).length,
    pending: rs.filter((r) => !isReviewed(r)).length,
  }));
  return patterns.sort((a, b) => b.teacherNoShows - a.teacherNoShows || b.total - a.total);
}

export function patternsBand(reports: NoShowReport[]) {
  const top = computeTeacherPatterns(reports)
    .filter((p) => p.teacherNoShows > 0)
    .slice(0, 3);
  return {
    total: reports.length,
    teacher: reports.filter((r) => r.isTeacherNoShow).length,
    student: reports.filter((r) => r.isStudentNoShow).length,
    pending: reports.filter((r) => !isReviewed(r)).length,
    topText: top.map((p) => `${p.teacherName} ${p.teacherNoShows}`).join("  ·  "),
  };
}

// --- People -----------------------------------------------------------------

export type Person = {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  countryCode: string;
  phone: string;
  userType: string;
  kioskCode: string;
  studentCode: string;
};

const asText = (value: unknown): string => (value === null || value === undefined ? "" : String(value));

/** EmployeeDataSource.mapSnapshotToEmployeeList, for the fields this screen uses. */
export function personFromDoc(id: string, data: Data): Person {
  const userType = asText(data.user_type);
  const rawKiosk = asText(data.kiosk_code);
  const kioskCode = userType === "student" && !rawKiosk ? id : rawKiosk;
  let studentCode = "";
  if (userType === "student") {
    const raw = data.student_code ?? data.studentCode ?? data.student_id;
    const code = raw === null || raw === undefined ? "" : String(raw).trim();
    studentCode = code || kioskCode;
  }
  return {
    id,
    firstName: asText(data.first_name),
    lastName: asText(data.last_name),
    email: asText(data["e-mail"]),
    countryCode: asText(data.country_code),
    phone: asText(data.phone_number),
    userType,
    kioskCode,
    studentCode,
  };
}

const sortKey = (p: Person) => `${p.firstName} ${p.lastName}`.trim().toLowerCase();
const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** Dedupe by id, keeping the first seen, then sort by lower-cased name (Dart compareTo). */
export function dedupeAndSortPeople(lists: Person[][]): Person[] {
  const seen = new Set<string>();
  const people: Person[] = [];
  for (const list of lists) {
    for (const p of list) {
      if (seen.has(p.id)) continue;
      seen.add(p.id);
      people.push(p);
    }
  }
  return people.sort((a, b) => compare(sortKey(a), sortKey(b)));
}

/** AppSearch over a person, as the screen and both pickers search. */
export function personMatches(p: Person, query: string): boolean {
  return appSearchMatches(query, {
    names: [`${p.firstName} ${p.lastName}`, `${p.lastName} ${p.firstName}`],
    emails: [p.email],
    phones: [p.phone, `${p.countryCode}${p.phone}`],
    ids: [p.id, p.studentCode, p.kioskCode],
  });
}

/** _employeeName: the name, or the email when there is none. */
export const personName = (p: Person): string => `${p.firstName} ${p.lastName}`.trim() || p.email;

/** What a picker row shows under a student's name. */
export const personCode = (p: Person): string => {
  const code = p.studentCode.trim() || p.kioskCode.trim();
  return code || p.id;
};

// --- Filters ----------------------------------------------------------------

export type TypeFilter = "all" | "teacher" | "student";
export type StatusFilter = "all" | "pending" | "reviewed";
export type DateFilter = "all" | "today" | "7d" | "30d" | "custom";
export type AttendanceFilter = "all" | "never_joined" | "late" | "present";

export type Filters = {
  search: string;
  type: TypeFilter;
  status: StatusFilter;
  date: DateFilter;
  attendance: AttendanceFilter;
  teacherId: string | null;
  studentId: string | null;
  from: Date | null;
  to: Date | null;
};

export const EMPTY_FILTERS: Filters = {
  search: "",
  type: "all",
  status: "all",
  date: "all",
  attendance: "all",
  teacherId: null,
  studentId: null,
  from: null,
  to: null,
};

export const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const endOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59, 999);
const addDays = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

/** _setDateFilter: the quick ranges, inclusive of today. */
export function withDateFilter(filters: Filters, value: Exclude<DateFilter, "custom">, now: Date): Filters {
  const today = startOfDay(now);
  if (value === "all") return { ...filters, date: value, from: null, to: null };
  if (value === "today") return { ...filters, date: value, from: today, to: today };
  if (value === "7d") return { ...filters, date: value, from: addDays(today, -6), to: today };
  return { ...filters, date: value, from: addDays(today, -29), to: today };
}

/** _pickDate: a picked day makes the range custom and keeps from ≤ to. */
export function withPickedDate(filters: Filters, isStart: boolean, picked: Date): Filters {
  if (isStart) {
    return { ...filters, date: "custom", from: picked, to: filters.to && filters.to.getTime() < picked.getTime() ? picked : filters.to };
  }
  return { ...filters, date: "custom", to: picked, from: filters.from && filters.from.getTime() > picked.getTime() ? picked : filters.from };
}

/** The date picker's bounds: 1 Jan 2024 to thirty days from now. */
export const datePickerBounds = (now: Date) => ({ first: new Date(2024, 0, 1), last: new Date(now.getTime() + 30 * 86400000) });

/** The "All" chip: every filter except the search box and month goes back. */
export const clearedFilters = (filters: Filters): Filters => ({ ...EMPTY_FILTERS, search: filters.search });

export const hasAdvancedFilters = (f: Filters) => f.teacherId !== null || f.studentId !== null || f.attendance !== "all" || f.date === "custom";
export const hasAnyFilters = (f: Filters) =>
  f.type !== "all" || f.status !== "all" || f.date !== "all" || f.attendance !== "all" || f.teacherId !== null || f.studentId !== null;

/** The last twelve months, newest first, as local month starts. */
export const monthOptions = (now: Date): Date[] => Array.from({ length: 12 }, (_, i) => new Date(now.getFullYear(), now.getMonth() - i, 1));

export const monthEnd = (month: Date) => new Date(month.getFullYear(), month.getMonth() + 1, 1);

/** _setMonth: a past month drops the quick date ranges, which mean nothing inside it. */
export function filtersForMonth(filters: Filters, month: Date | null): Filters {
  if (month !== null && filters.date !== "custom") return { ...filters, date: "all", from: null, to: null };
  return filters;
}

export const sameMonth = (a: Date | null, b: Date | null) =>
  a === b || (a !== null && b !== null && a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth());

function matchesDate(r: NoShowReport, f: Filters): boolean {
  if (!f.from && !f.to) return true;
  const when = reportWhen(r);
  if (!when) return false;
  if (f.from && when.getTime() < startOfDay(f.from).getTime()) return false;
  if (f.to && when.getTime() > endOfDay(f.to).getTime()) return false;
  return true;
}

function matchesPeople(r: NoShowReport, f: Filters, enriching: boolean): boolean {
  if (f.teacherId !== null && r.teacherId !== f.teacherId && (r.teacherPresence?.userId ?? null) !== f.teacherId) {
    return enriching && r.teacherPresence === null;
  }
  if (f.studentId !== null && !r.studentPresences.some((p) => p.userId === f.studentId)) {
    return enriching && r.studentPresences.length === 0;
  }
  return true;
}

/** _presenceTargets: whose attendance the attendance filter looks at. */
export function presenceTargets(r: NoShowReport, f: Filters): Presence[] {
  if (f.type === "teacher") return r.teacherPresence ? [r.teacherPresence] : [];
  if (f.studentId !== null) return r.studentPresences.filter((p) => p.userId === f.studentId);
  if (f.type === "student") return r.studentPresences;
  return relevantPresences(r);
}

function matchesAttendance(r: NoShowReport, f: Filters, enriching: boolean): boolean {
  if (f.attendance === "all") return true;
  const targets = presenceTargets(r, f);
  if (targets.length === 0) return enriching;
  if (f.attendance === "never_joined") return targets.some((p) => !presenceJoined(p));
  if (f.attendance === "late") return targets.some(presenceJoinedLate);
  return targets.some((p) => p.totalPresentMinutes > 0);
}

/** _filtered: what the list and the patterns band show. */
export function filterReports(reports: NoShowReport[], f: Filters, people: Person[], enriching: boolean): NoShowReport[] {
  const matchingIds = new Set(people.filter((p) => personMatches(p, f.search)).map((p) => p.id).filter((id) => id !== ""));
  return reports.filter((r) => {
    if (!matchesDate(r, f)) return false;
    if (!matchesPeople(r, f, enriching)) return false;
    if (!matchesAttendance(r, f, enriching)) return false;
    if (f.type === "teacher" && !r.isTeacherNoShow) return false;
    if (f.type === "student" && !r.isStudentNoShow) return false;
    if (f.status === "pending" && isReviewed(r)) return false;
    if (f.status === "reviewed" && !isReviewed(r)) return false;
    if (!f.search.trim()) return true;
    if (r.teacherId !== null && matchingIds.has(r.teacherId)) return true;
    if (matchingIds.has(r.reportedBy) || r.studentPresences.some((p) => p.userId !== null && matchingIds.has(p.userId))) return true;
    return appSearchMatches(f.search, {
      names: [r.teacherName, r.reporterName, ...r.studentNames],
      emails: [r.reviewedByEmail ?? ""],
      ids: [r.id, r.shiftId, r.reportedBy, r.teacherId ?? "", r.reviewedBy ?? "", ...r.studentPresences.map((p) => p.userId ?? "")],
      additionalValues: [r.shiftName],
    });
  });
}

/** _studentPresencesForDisplay: a picked student narrows the rows shown. */
export const studentPresencesForDisplay = (r: NoShowReport, studentId: string | null): Presence[] =>
  studentId === null ? r.studentPresences : r.studentPresences.filter((p) => p.userId === studentId);

// --- Text -------------------------------------------------------------------

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const two = (n: number) => String(n).padStart(2, "0");

/** DateFormat('h:mm a') with the default (English) locale. */
export const clockText = (d: Date) => `${d.getHours() % 12 === 0 ? 12 : d.getHours() % 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? "AM" : "PM"}`;
/** DateFormat('MMM d, yyyy · h:mm a'). */
export const cardDateText = (d: Date | null) => (d ? `${MONTHS[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} · ${clockText(d)}` : "");
/** DateFormat('MMM d'), used by the date buttons. */
export const shortDayText = (d: Date) => `${MONTHS[d.getMonth()]} ${d.getDate()}`;

/** _scheduleText. */
export function scheduleText(r: NoShowReport): string {
  if (!r.shiftStart) return "";
  const start = cardDateText(r.shiftStart);
  if (!r.shiftEnd) return start;
  return `${start}-${clockText(r.shiftEnd)}`;
}

export function joinOffsetText(t: T, minutes: number | null): string {
  if (minutes === null) return "";
  if (minutes > 0) return t("{minutes} min late", { minutes });
  if (minutes < 0) return t("{minutes} min early", { minutes: Math.abs(minutes) });
  return t("On time");
}

/** _presenceDetail. */
export function presenceDetail(t: T, p: Presence): string {
  const pieces: string[] = [];
  if (!p.firstJoinedAt) {
    pieces.push(t("No join recorded"));
  } else {
    pieces.push(t("Joined {time}", { time: clockText(p.firstJoinedAt) }));
    const offset = joinOffsetText(t, p.joinOffsetMinutes);
    if (offset) pieces.push(offset);
  }
  pieces.push(t("Present {minutes} min", { minutes: p.totalPresentMinutes }));
  return pieces.join(" · ");
}

export const roleLabel = (t: T, p: Presence) => (p.role === "teacher" ? t("Teacher") : t("Student"));

/** _reviewerLabel. */
export function reviewerLabel(r: NoShowReport): string {
  return r.reviewedByName?.trim() || r.reviewedByEmail?.trim() || r.reviewedBy?.trim() || "";
}

/** The ten actions a reviewer can tick, with the keys that are stored. */
export const REVIEW_ACTIONS: readonly { key: string; label: string }[] = [
  { key: "contacted_teacher", label: "Contacted teacher" },
  { key: "contacted_student_parent", label: "Contacted student or parent" },
  { key: "confirmed_teacher_late", label: "Confirmed teacher joined late" },
  { key: "confirmed_student_late", label: "Confirmed student joined late" },
  { key: "excused_absence", label: "Excused absence" },
  { key: "rescheduled_class", label: "Rescheduled class" },
  { key: "technical_issue_followup", label: "Technical issue follow-up" },
  { key: "payroll_billing_followup", label: "Billing/payroll follow-up" },
  { key: "escalated_to_admin", label: "Escalated to admin" },
  { key: "false_alarm", label: "False alarm/no action needed" },
];

/** _reviewActionLabelsForReport: keys re-read in the reader's language, stored labels as fallback. */
export function reviewActionLabels(t: T, r: NoShowReport): string[] {
  const byKey = new Map(REVIEW_ACTIONS.map((a) => [a.key, t(a.label)]));
  if (r.reviewActions.length) {
    const resolved: string[] = [];
    r.reviewActions.forEach((key, i) => {
      const fallback = i < r.reviewActionLabels.length ? r.reviewActionLabels[i] : key;
      const label = byKey.get(key) ?? fallback;
      if (label.trim()) resolved.push(label);
    });
    return resolved;
  }
  return r.reviewActionLabels;
}

export const alertTypes = (t: T, r: NoShowReport): string[] => [
  ...(r.isTeacherNoShow ? [t("Teacher no-show")] : []),
  ...(r.isStudentNoShow ? [t("Student no-show")] : []),
];

function presenceSummary(t: T, p: Presence): string {
  const name = p.name.trim() || roleLabel(t, p);
  return `${name} - ${presenceDetail(t, p)}`;
}

/** _summaryText: what "Copy summary" puts on the clipboard. */
export function summaryText(t: T, r: NoShowReport, studentId: string | null): string {
  const reviewer = reviewerLabel(r);
  const labels = reviewActionLabels(t, r);
  const note = r.reviewNote?.trim() ?? "";
  const schedule = scheduleText(r);
  const lines = [
    `${t("Class")}: ${r.shiftName}`,
    `${t("Alert")}: ${alertTypes(t, r).join(", ")}`,
    ...(schedule ? [`${t("Scheduled")}: ${schedule}`] : []),
    ...(r.detectedAfterMinutes !== null ? [`${t("Detected")}: ${t("Flagged after {minutes} min", { minutes: r.detectedAfterMinutes })}`] : []),
    ...(r.teacherPresence ? [`${t("Teacher")}: ${presenceSummary(t, r.teacherPresence)}`] : []),
    ...studentPresencesForDisplay(r, studentId).map((p) => `${t("Student")}: ${presenceSummary(t, p)}`),
    `${t("Status")}: ${isReviewed(r) ? t("Reviewed") : t("Needs review")}`,
    ...(reviewer ? [t("Reviewed by {name}", { name: reviewer })] : []),
    ...(labels.length ? [t("Actions: {actions}", { actions: labels.join(", ") })] : []),
    ...(note ? [t("Note: {note}", { note })] : []),
  ];
  return lines.join("\n");
}

// --- Reviewing a no-show ----------------------------------------------------

export type ReviewDraft = { actionKeys: string[]; actionLabels: string[]; note: string };

/** ReviewDialog: something must be ticked or typed before it can be sent. */
export const canSubmitReview = (selected: ReadonlySet<string>, note: string) => selected.size > 0 || note.trim() !== "";

/** ReviewDialog._submit: actions in list order, labels in the reviewer's language. */
export function reviewDraft(t: T, selected: ReadonlySet<string>, note: string): ReviewDraft {
  const picked = REVIEW_ACTIONS.filter((a) => selected.has(a.key));
  return { actionKeys: picked.map((a) => a.key), actionLabels: picked.map((a) => t(a.label)), note: note.trim() };
}

/** NoShowService._reviewerIdentity, from the signed-in user and their users doc. */
export function reviewerIdentity(
  user: { uid: string; email: string | null; displayName: string | null },
  data: Data | null,
): { name: string | null; email: string | null } {
  let email = cleanString(user.email);
  let name = cleanString(user.displayName);
  if (data) {
    const first = firstNonEmpty([nullableString(data.first_name), nullableString(data.firstName)]);
    const last = firstNonEmpty([nullableString(data.last_name), nullableString(data.lastName)]);
    name = firstNonEmpty([nullableString(data.display_name), nullableString(data.displayName), `${first} ${last}`, nullableString(data.name), name]);
    email = firstNonEmpty([nullableString(data.email), nullableString(data.personal_email), nullableString(data.personalEmail), email]);
  }
  const cleanEmail = cleanString(email);
  const cleanName = firstNonEmpty([name, cleanEmail, user.uid]);
  return { name: cleanName || null, email: cleanEmail || null };
}

/**
 * NoShowService.markReviewed: the update written to the alert's own document.
 * `serverTimestamp` and `deleteField` are passed in so this stays free of the SDK.
 */
export function markReviewedUpdate<S, D>(
  uid: string | null,
  reviewer: { name: string | null; email: string | null },
  draft: ReviewDraft,
  sentinels: { serverTimestamp: () => S; deleteField: () => D },
): Record<string, unknown> {
  const keys = draft.actionKeys.map(cleanString).filter((s) => s !== "");
  const labels = draft.actionLabels.map(cleanString).filter((s) => s !== "");
  const note = cleanString(draft.note);
  const update: Record<string, unknown> = {
    status: "reviewed",
    reviewed_at: sentinels.serverTimestamp(),
    review_actions: keys,
    review_action_labels: labels,
  };
  if (uid) update.reviewed_by = uid;
  if (reviewer.name !== null) update.reviewed_by_name = reviewer.name;
  if (reviewer.email !== null) update.reviewed_by_email = reviewer.email;
  update.review_note = note ? note : sentinels.deleteField();
  return update;
}

/** The row after a successful review, as Flutter's copyWith leaves it. */
export function withLocalReview(
  r: NoShowReport,
  uid: string | null,
  reviewer: { name: string | null; email: string | null },
  draft: ReviewDraft,
  reviewedAt: Date,
): NoShowReport {
  const note = cleanString(draft.note);
  return {
    ...r,
    status: "reviewed",
    reviewedBy: uid ?? r.reviewedBy,
    reviewedByName: reviewer.name ?? r.reviewedByName,
    reviewedByEmail: reviewer.email ?? r.reviewedByEmail,
    reviewedAt,
    reviewActions: draft.actionKeys.map(cleanString).filter((s) => s !== ""),
    reviewActionLabels: draft.actionLabels.map(cleanString).filter((s) => s !== ""),
    reviewNote: note ? note : r.reviewNote,
  };
}

// --- Dropped out: the presence overview -------------------------------------

export type Tally = { drops: number; secondsLost: number; longestSeconds: number; neverReturned: number };
export type Spell = { from: Date | null; seconds: number | null; returned: boolean; cause: string; studentsWaiting: string[]; roomWasEmpty: boolean };
export type DropReview = { reviewedByName: string | null; reviewedByEmail: string | null; actionKeys: string[]; actionLabels: string[]; note: string | null };
export type Occasion = {
  shiftId: string | null;
  className: string | null;
  students: string[];
  startedAt: Date | null;
  endedAt: Date | null;
  drops: number;
  secondsLost: number;
  neverReturned: number;
  spells: Spell[];
  review: DropReview | null;
};
export type TeacherReport = { uid: string; name: string | null; classes: number; classesWithADrop: number; counted: Tally; platformDrops: number; occasions: Occasion[] };

/** PresenceTally._int. */
export function tallyInt(value: unknown): number {
  if (typeof value === "number" && Number.isFinite(value)) return Math.trunc(value);
  const text = value === null || value === undefined ? "" : String(value);
  return /^[+-]?\d+$/.test(text) ? parseInt(text, 10) : 0;
}

const isMap = (value: unknown): value is Data => !!value && typeof value === "object" && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.map((s) => String(s)).filter((s) => s !== "") : []);

export function tallyFrom(data: unknown): Tally {
  if (!isMap(data)) return { drops: 0, secondsLost: 0, longestSeconds: 0, neverReturned: 0 };
  return { drops: tallyInt(data.drops), secondsLost: tallyInt(data.secondsLost), longestSeconds: tallyInt(data.longestSeconds), neverReturned: tallyInt(data.neverReturned) };
}

/** PresenceSpell._time: epoch milliseconds, 0 meaning none. */
export function epochTime(value: unknown): Date | null {
  let ms: number | null = null;
  if (typeof value === "number" && Number.isFinite(value)) ms = Math.trunc(value);
  else {
    const text = value === null || value === undefined ? "" : String(value);
    if (/^[+-]?\d+$/.test(text)) ms = parseInt(text, 10);
  }
  return ms === null || ms === 0 ? null : new Date(ms);
}

export function spellFrom(data: Data): Spell {
  const seconds = data.seconds;
  let secs: number | null = null;
  if (typeof seconds === "number" && Number.isFinite(seconds)) secs = Math.trunc(seconds);
  else if (/^[+-]?\d+$/.test(seconds === null || seconds === undefined ? "" : String(seconds))) secs = parseInt(String(seconds), 10);
  return {
    from: epochTime(data.from),
    seconds: secs,
    returned: data.returned !== false,
    cause: String(data.cause ?? "individual"),
    studentsWaiting: strings(data.studentsWaiting),
    roomWasEmpty: data.roomWasEmpty === true,
  };
}

export const spellIsOurs = (s: Spell) => s.cause !== "individual";

/** PresenceReview.fromMap: only a reviewed verdict counts. */
export function dropReviewFrom(data: unknown): DropReview | null {
  if (!isMap(data)) return null;
  if (String(data.status ?? "").toLowerCase() !== "reviewed") return null;
  const note = String(data.review_note ?? "").trim();
  return {
    reviewedByName: nullableString(data.reviewed_by_name),
    reviewedByEmail: nullableString(data.reviewed_by_email),
    actionKeys: strings(data.review_actions),
    actionLabels: strings(data.review_action_labels),
    note: note ? note : null,
  };
}

export function occasionFrom(data: Data): Occasion {
  return {
    shiftId: nullableString(data.shiftId),
    className: nullableString(data.className),
    students: strings(data.students),
    startedAt: epochTime(data.startedAt),
    endedAt: epochTime(data.endedAt),
    drops: tallyInt(data.drops),
    secondsLost: tallyInt(data.secondsLost),
    neverReturned: tallyInt(data.neverReturned),
    spells: Array.isArray(data.spells) ? data.spells.filter(isMap).map(spellFrom) : [],
    review: dropReviewFrom(data.review),
  };
}

/** PresenceReport.fromMap: hub handovers and restarts are ours, counted apart. */
export function teacherReportFrom(data: Data): TeacherReport {
  const byCause = data.by_cause;
  const ours = isMap(byCause) ? tallyFrom(byCause.platform).drops + tallyFrom(byCause.simultaneous).drops : 0;
  return {
    uid: String(data.uid ?? ""),
    name: typeof data.name === "string" ? data.name : null,
    classes: tallyInt(data.classes),
    classesWithADrop: tallyInt(data.classes_with_a_drop),
    counted: tallyFrom(data.counted),
    platformDrops: ours,
    occasions: Array.isArray(data.occasions) ? data.occasions.filter(isMap).map(occasionFrom) : [],
  };
}

/** PresenceReportService.overview: anything unexpected reads as nobody. */
export function overviewFrom(result: unknown): TeacherReport[] {
  if (!isMap(result)) return [];
  const teachers = result.teachers;
  if (!Array.isArray(teachers)) return [];
  return teachers.filter(isMap).map(teacherReportFrom);
}

export type Period = "weekly" | "monthly";

/** _periodStart: UTC, weeks Monday to Sunday, as the server counts them. */
export function periodStart(period: Period, stepsBack: number, now: Date): Date {
  if (period === "monthly") return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - stepsBack, 1));
  const weekday = now.getUTCDay() === 0 ? 7 : now.getUTCDay();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - (weekday - 1) - 7 * stepsBack));
}

/** What getPresenceOverview is asked for: midday on the first day, so no time zone tips it back. */
export const overviewPayload = (period: Period, start: Date) => ({
  periodType: period,
  referenceDate: new Date(start.getTime() + 12 * 3600000).toISOString(),
});

/** _periodLabel: "December 2026", or "Nov 30 – Dec 6" in the reader's locale, read in UTC. */
export function periodLabel(period: Period, start: Date, locale: "en" | "fr"): string {
  const tag = locale === "fr" ? "fr-FR" : "en-US";
  if (period === "monthly") return new Intl.DateTimeFormat(tag, { month: "long", year: "numeric", timeZone: "UTC" }).format(start);
  const end = new Date(start.getTime() + 6 * 86400000);
  const format = new Intl.DateTimeFormat(tag, { month: "short", day: "numeric", timeZone: "UTC" });
  return `${format.format(start)} – ${format.format(end)}`;
}

/** "December 2026" / "décembre 2026" for a local month (MaterialLocalizations.formatMonthYear). */
export const monthYearLabel = (month: Date, locale: "en" | "fr") =>
  new Intl.DateTimeFormat(locale === "fr" ? "fr-FR" : "en-US", { month: "long", year: "numeric" }).format(month);

export type OverviewFilter = "all" | "neverReturned" | "leftWaiting" | "needsReview" | "repeated";
export const OVERVIEW_FILTERS: readonly OverviewFilter[] = ["all", "neverReturned", "leftWaiting", "needsReview", "repeated"];

export const someoneWasWaiting = (o: Occasion) => o.spells.some((s) => s.studentsWaiting.length > 0);
export const withDrops = (teachers: TeacherReport[]) => teachers.filter((t) => t.counted.drops > 0);

function passesFilter(t: TeacherReport, filter: OverviewFilter): boolean {
  switch (filter) {
    case "neverReturned":
      return t.counted.neverReturned > 0;
    case "leftWaiting":
      return t.occasions.some(someoneWasWaiting);
    case "needsReview":
      return t.occasions.some((o) => o.review === null);
    case "repeated":
      return t.counted.drops >= 2;
    default:
      return true;
  }
}

export function filterCounts(teachers: TeacherReport[]): Record<OverviewFilter, number> {
  const list = withDrops(teachers);
  return {
    all: list.length,
    neverReturned: list.filter((t) => passesFilter(t, "neverReturned")).length,
    leftWaiting: list.filter((t) => passesFilter(t, "leftWaiting")).length,
    needsReview: list.filter((t) => passesFilter(t, "needsReview")).length,
    repeated: list.filter((t) => passesFilter(t, "repeated")).length,
  };
}

/** _visible: everyone who dropped out, narrowed by the picker, the chip and the search. */
export function visibleTeachers(teachers: TeacherReport[], query: string, filter: OverviewFilter, pickedUid: string | null): TeacherReport[] {
  const q = query.trim().toLowerCase();
  return withDrops(teachers).filter((t) => {
    if (pickedUid && t.uid !== pickedUid) return false;
    if (!passesFilter(t, filter)) return false;
    if (!q) return true;
    if ((t.name ?? t.uid).toLowerCase().includes(q)) return true;
    return t.occasions.some((o) => (o.className ?? "").toLowerCase().includes(q) || o.students.some((s) => s.toLowerCase().includes(q)));
  });
}

export function scoreboard(teachers: TeacherReport[]) {
  let drops = 0;
  let secondsLost = 0;
  let neverReturned = 0;
  for (const t of teachers) {
    drops += t.counted.drops;
    secondsLost += t.counted.secondsLost;
    neverReturned += t.counted.neverReturned;
  }
  return { affected: teachers.length, drops, timeLost: formatDuration(secondsLost), neverReturned };
}

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** _OccasionList._clock: "9:05 am". */
export const occasionClock = (d: Date) => `${d.getHours() % 12 === 0 ? 12 : d.getHours() % 12}:${two(d.getMinutes())} ${d.getHours() < 12 ? "am" : "pm"}`;

/** _OccasionList._when: "Mon 30 Nov, 9:05 am". */
export function occasionWhen(d: Date | null): string {
  if (!d) return "";
  const weekday = d.getDay() === 0 ? 7 : d.getDay();
  return `${DAYS[weekday - 1]} ${d.getDate()} ${MONTHS[d.getMonth()]}, ${occasionClock(d)}`;
}

export const occasionStudentLine = (o: Occasion) => describeStudents(o.students);

/** One spell as a line: when, back after / never back, and whether it was ours. */
export function spellLine(t: T, s: Spell): string {
  return [
    s.from ? occasionClock(s.from) : "",
    s.returned ? t("back after {lost}", { lost: formatDuration(s.seconds ?? 0) }) : t("did not get back in"),
    spellIsOurs(s) ? t("our side") : "",
  ]
    .filter((part) => part !== "")
    .join(" — ");
}

/** The review dialog's subject for one class. */
export const occasionSubject = (o: Occasion) => [occasionWhen(o.startedAt), o.className ?? ""].filter((p) => p !== "").join(" · ");

/** What reviewPresenceDrop is sent, exactly as Flutter sends it. */
export const reviewDropPayload = (shiftId: string, reviewerName: string, draft: ReviewDraft) => ({
  shiftId,
  reviewerName,
  actions: draft.actionKeys,
  actionLabels: draft.actionLabels,
  note: draft.note,
});

/** The verdict shown straight after a review, without reloading. */
export const localDropReview = (reviewerName: string, draft: ReviewDraft): DropReview => ({
  reviewedByName: reviewerName,
  reviewedByEmail: null,
  actionKeys: draft.actionKeys,
  actionLabels: draft.actionLabels,
  note: draft.note.trim() ? draft.note.trim() : null,
});

/** PresenceReview.reviewer. */
export const dropReviewer = (r: DropReview) => r.reviewedByName?.trim() || r.reviewedByEmail?.trim() || "";
export const dropReviewLabels = (r: DropReview) => (r.actionLabels.length ? r.actionLabels : r.actionKeys);

export { formatDuration };
