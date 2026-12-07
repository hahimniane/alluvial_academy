/**
 * Pure rules for the admin Student Attendance page — a port of the Flutter
 * `AdminStudentAttendanceScreen`
 * (lib/features/student/screens/admin_student_attendance_screen.dart), its
 * service (…/services/admin_student_attendance_service.dart) and model
 * (…/models/student_attendance_overview.dart).
 *
 * Every number comes from the same callable Flutter calls,
 * `getAdminStudentAttendanceOverview`, so the counts are the server's; this
 * file only reads the answer the way the Dart model reads it and reproduces
 * the screen's period stepping, labels and search.
 */

import { appSearchMatches } from "./appSearch.ts";

type Data = Record<string, unknown>;

// ─── Model (StudentAttendanceOverview.fromMap) ─────────────────────────────

export type AttendanceRow = {
  studentId: string;
  studentName: string;
  studentEmail: string;
  studentPhone: string;
  totalPresenceMinutes: number;
  totalTeacherOverlapMinutes: number;
  scheduledClasses: number;
  attendedClasses: number;
  absentClasses: number;
  lateClasses: number;
  attendanceRate: number;
  punctualityRate: number;
};

export type AttendanceTotals = {
  totalPresenceMinutes: number;
  totalTeacherOverlapMinutes: number;
  scheduledClasses: number;
  attendedClasses: number;
  absentClasses: number;
  lateClasses: number;
  attendanceRate: number;
};

export type AttendanceOverview = {
  periodType: string;
  periodStart: Date | null;
  periodEnd: Date | null;
  students: AttendanceRow[];
  totals: AttendanceTotals;
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** Dart `_asDouble`: a number, else a parsable string, else 0. */
export function asDouble(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? value : 0;
  const raw = text(value).trim();
  if (!raw) return 0;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Dart `_asInt`: a number rounded (half away from zero), else an integer string, else 0. */
export function asInt(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? roundHalfAway(value) : 0;
  const raw = text(value).trim();
  return /^[+-]?\d+$/.test(raw) ? Number.parseInt(raw, 10) : 0;
}

const roundHalfAway = (n: number) => (n < 0 ? -Math.round(-n) : Math.round(n));

/** Dart `DateTime.tryParse` on an ISO string; anything unparsable is null. */
function parseDate(value: unknown): Date | null {
  const raw = text(value).trim();
  if (!raw) return null;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const asMap = (value: unknown): Data => (value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {});

export function parseRow(map: Data): AttendanceRow {
  return {
    studentId: text(map.student_id),
    studentName: text(map.student_name),
    studentEmail: text(map.student_email),
    studentPhone: text(map.student_phone),
    totalPresenceMinutes: asDouble(map.total_presence_minutes),
    totalTeacherOverlapMinutes: asDouble(map.total_teacher_overlap_minutes),
    scheduledClasses: asInt(map.scheduled_classes),
    attendedClasses: asInt(map.attended_classes),
    absentClasses: asInt(map.absent_classes),
    lateClasses: asInt(map.late_classes),
    attendanceRate: asDouble(map.attendance_rate),
    punctualityRate: asDouble(map.punctuality_rate),
  };
}

export function parseOverview(raw: unknown): AttendanceOverview {
  const map = asMap(raw);
  const totals = asMap(map.totals);
  const students = Array.isArray(map.students)
    ? map.students.filter((item): item is Data => Boolean(item) && typeof item === "object" && !Array.isArray(item)).map(parseRow)
    : [];
  return {
    periodType: text(map.period_type),
    periodStart: parseDate(map.period_start),
    periodEnd: parseDate(map.period_end),
    students,
    totals: {
      totalPresenceMinutes: asDouble(totals.total_presence_minutes),
      totalTeacherOverlapMinutes: asDouble(totals.total_teacher_overlap_minutes),
      scheduledClasses: asInt(totals.scheduled_classes),
      attendedClasses: asInt(totals.attended_classes),
      absentClasses: asInt(totals.absent_classes),
      lateClasses: asInt(totals.late_classes),
      attendanceRate: asDouble(totals.attendance_rate),
    },
  };
}

// ─── Request (AdminStudentAttendanceService.loadOverview) ──────────────────

export type Period = "weekly" | "monthly";

export function overviewRequest(period: Period, referenceDate: Date, forceRefresh: boolean) {
  return { periodType: period, referenceDate: referenceDate.toISOString(), forceRefresh };
}

// ─── Period stepping (_setPeriod, _movePeriod, _canMoveNext) ───────────────

const DAY_MS = 86_400_000;

/** One step back (-1) or forward (+1): seven days, or the 1st of the next/previous local month. */
export function movedReference(period: Period, current: Date, direction: number): Date {
  if (period === "weekly") return new Date(current.getTime() + 7 * DAY_MS * direction);
  return new Date(current.getFullYear(), current.getMonth() + direction, 1);
}

/** The forward arrow is off once the next step would pass today (weekly) or this month (monthly). */
export function canMoveNext(period: Period, reference: Date, now: Date): boolean {
  if (period === "monthly") {
    return reference.getFullYear() < now.getFullYear() || (reference.getFullYear() === now.getFullYear() && reference.getMonth() < now.getMonth());
  }
  const next = new Date(reference.getTime() + 7 * DAY_MS);
  return next.getTime() <= now.getTime();
}

// ─── Labels ────────────────────────────────────────────────────────────────

export type Locale = "en" | "fr";

const MONTHS: Record<Locale, string[]> = {
  en: ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"],
  // intl's French abbreviated month names (DateFormat 'MMM', locale fr).
  fr: ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."],
};

/** DateFormat('MMM d, yyyy') in the app's language, local time. */
export const shortDate = (d: Date, locale: Locale) => `${MONTHS[locale][d.getMonth()]} ${d.getDate()}, ${d.getFullYear()}`;

/**
 * `_periodLabel`: start and (exclusive end minus one day), both in local time,
 * or nothing until the first answer arrives. The server's periods start at UTC
 * midnight, so west of UTC both ends read a day earlier — exactly as Flutter
 * shows them.
 */
export function periodLabel(overview: Pick<AttendanceOverview, "periodStart" | "periodEnd"> | null, locale: Locale): string {
  const start = overview?.periodStart;
  const end = overview?.periodEnd;
  if (!start || !end) return "";
  const last = new Date(end.getTime() - DAY_MS);
  return `${shortDate(start, locale)} – ${shortDate(last, locale)}`;
}

/** studentAttendanceHoursValue((minutes / 60).toStringAsFixed(1)). */
export const hoursValue = (minutes: number) => `${(minutes / 60).toFixed(1)} h`;

/** '${(rate * 100).round()}%'. */
export const ratePercent = (rate: number) => `${roundHalfAway(rate * 100)}%`;

/** The avatar letter: the trimmed name's first character upper-cased, or "?". */
export function initialOf(name: string) {
  const trimmed = name.trim();
  return trimmed ? trimmed.slice(0, 1).toUpperCase() : "?";
}

/** The search box: name, e-mail, phone and id through AppSearch.matches. */
export function filterStudents(rows: AttendanceRow[], query: string) {
  return rows.filter((s) => appSearchMatches(query, { names: [s.studentName], emails: [s.studentEmail], phones: [s.studentPhone], ids: [s.studentId] }));
}

// ─── Words (app_en.arb / app_fr.arb, studentAttendance*) ───────────────────

const EN = {
  title: "Student attendance & class time",
  subtitle: "Actual time students spent in scheduled classes, based on recorded joins and leaves.",
  weekly: "Weekly",
  monthly: "Monthly",
  previous: "Previous period",
  next: "Next period",
  refresh: "Refresh attendance",
  searchHint: "Search students by name, email, phone, or ID",
  tracked: (count: number) => `${count} students tracked`,
  classTime: "Class time",
  attended: "Attended",
  missed: "Missed",
  late: "Late",
  rate: "Attendance",
  noDataTitle: "No attendance data yet",
  noDataBody: "Attendance will appear after scheduled classes have been processed.",
  loadError: "Could not load student attendance. Please try again.",
  retry: "Retry",
};

const FR: typeof EN = {
  title: "Présence et temps de classe des élèves",
  subtitle: "Temps réel passé par les élèves dans les cours planifiés, selon les heures d’arrivée et de départ enregistrées.",
  weekly: "Hebdomadaire",
  monthly: "Mensuel",
  previous: "Période précédente",
  next: "Période suivante",
  refresh: "Actualiser la présence",
  searchHint: "Rechercher par nom, e-mail, téléphone ou identifiant",
  tracked: (count: number) => `${count} élèves suivis`,
  classTime: "Temps de classe",
  attended: "Présences",
  missed: "Absences",
  late: "Retards",
  rate: "Présence",
  noDataTitle: "Aucune donnée de présence",
  noDataBody: "La présence apparaîtra après le traitement des cours planifiés.",
  loadError: "Impossible de charger la présence des élèves. Réessayez.",
  retry: "Réessayer",
};

export type AttendanceWords = typeof EN;

/** The screen's texts in the app's language (the same strings as the Flutter ARB files). */
export const attendanceWords = (locale: Locale): AttendanceWords => (locale === "fr" ? FR : EN);
