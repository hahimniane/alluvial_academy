/**
 * Pure rules for the Progress screen — a line-for-line port of the Flutter
 * `StudentProgressScreen` (lib/features/student/screens/
 * student_progress_screen.dart): `_loadAnalytics` (the report → numbers
 * mapping, with its fallbacks and clamps), the class status rule, the row and
 * sheet texts, and the number formats. No Firebase here, so every rule is
 * unit-tested.
 *
 * Flutter shows most of this screen in English whatever the app language; only
 * the strings it reads from app_fr.arb change in French (see
 * `progressLocalizedText`). Dates use Flutter's DateFormat with no locale set
 * (US English), in the browser's local time.
 */

type Data = Record<string, unknown>;

export type ProgressPeriod = "weekly" | "monthly";

/** Flutter opens on Monthly. */
export const DEFAULT_PROGRESS_PERIOD: ProgressPeriod = "monthly";

export type ClassStatus = "attended" | "late" | "leftEarly" | "missed" | "cancelled";
export type ClassSession = { join: Date | null; leave: Date | null; minutes: number };
export type ClassAttendance = {
  shiftId: string;
  start: Date | null;
  end: Date | null;
  subject: string;
  status: ClassStatus;
  joinOffsetMinutes: number | null;
  presenceMinutes: number;
  teacherOverlapMinutes: number;
  teacherPresent: boolean;
  joinCount: number;
  firstJoin: Date | null;
  lastLeave: Date | null;
  sessions: ClassSession[];
  teacherAbsent: boolean;
};

export type ProgressAnalytics = {
  hasReport: boolean;
  scheduledClasses: number;
  attendedClasses: number;
  absentClasses: number;
  lateClasses: number;
  onTimeClasses: number;
  arrivedBeforeStartClasses: number;
  teacherAbsentIncidents: number;
  joinsBeforeStartEvents: number;
  totalPresenceMinutes: number;
  totalOverlapMinutes: number;
  attendanceRate: number;
  punctualityRate: number;
  lateRate: number;
  presenceCoverageRate: number;
  teacherOverlapRate: number;
  averageJoinOffsetMinutes: number;
  classes: ClassAttendance[];
};

export const EMPTY_ANALYTICS: ProgressAnalytics = {
  hasReport: false,
  scheduledClasses: 0,
  attendedClasses: 0,
  absentClasses: 0,
  lateClasses: 0,
  onTimeClasses: 0,
  arrivedBeforeStartClasses: 0,
  teacherAbsentIncidents: 0,
  joinsBeforeStartEvents: 0,
  totalPresenceMinutes: 0,
  totalOverlapMinutes: 0,
  attendanceRate: 0,
  punctualityRate: 0,
  lateRate: 0,
  presenceCoverageRate: 0,
  teacherOverlapRate: 0,
  averageJoinOffsetMinutes: 0,
  classes: [],
};

// ─── Dart number helpers ───────────────────────────────────────────────────

/** Dart `num.round()`: halves round away from zero (JS rounds -2.5 to -2). */
export function dartRound(value: number) {
  return value < 0 ? -Math.round(-value) : Math.round(value);
}

function asMap(value: unknown): Data {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};
}

/** `_asInt`: ints as is, other numbers rounded, numeric strings parsed as ints, else 0. */
export function asInt(value: unknown): number {
  if (typeof value === "number") return Number.isFinite(value) ? (Number.isInteger(value) ? value : dartRound(value)) : 0;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return /^[+-]?\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : 0;
  }
  return 0;
}

/** `_asDouble`: numbers, numeric strings, else null (so the screen's fallbacks apply). */
export function asDouble(value: unknown): number | null {
  if (typeof value === "number") return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return null;
    const parsed = Number(trimmed);
    return Number.isNaN(parsed) ? null : parsed;
  }
  return null;
}

/** `_parseDate`: a non-blank string parsed to a date, else null. */
export function parseDate(value: unknown): Date | null {
  if (typeof value !== "string" || !value.trim()) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));

// ─── _loadAnalytics ────────────────────────────────────────────────────────

/** One `shift_breakdown` entry → a class row, with the screen's status rule. */
export function classFromBreakdown(entry: unknown): ClassAttendance {
  const item = asMap(entry);
  const cancelled = item.cancelled === true || item.status === "cancelled";
  const attended = item.attended === true;
  const late = item.late === true;
  const presenceMinutes = asDouble(item.student_presence_minutes) ?? 0;
  const joinEvents = asInt(item.join_events);
  const joinedAtAll = presenceMinutes > 0 || joinEvents > 0 || asDouble(item.first_join_offset_minutes) !== null;
  const status: ClassStatus = cancelled ? "cancelled" : attended ? (late ? "late" : "attended") : joinedAtAll ? "leftEarly" : "missed";
  const sessions: ClassSession[] = Array.isArray(item.sessions)
    ? item.sessions.map((raw) => {
        const s = asMap(raw);
        return { join: parseDate(s.join_iso), leave: parseDate(s.leave_iso), minutes: asDouble(s.minutes) ?? 0 };
      })
    : [];
  return {
    shiftId: item.shift_id === null || item.shift_id === undefined ? "" : String(item.shift_id),
    start: parseDate(item.shift_start_iso),
    end: parseDate(item.shift_end_iso),
    subject: item.subject === null || item.subject === undefined ? "" : String(item.subject),
    status,
    joinOffsetMinutes: asDouble(item.first_join_offset_minutes),
    presenceMinutes,
    teacherOverlapMinutes: asDouble(item.teacher_overlap_minutes) ?? 0,
    teacherPresent: item.teacher_present === true,
    joinCount: joinEvents,
    firstJoin: parseDate(item.first_join_iso),
    lastLeave: parseDate(item.last_leave_iso),
    sessions,
    teacherAbsent: item.student_present_teacher_absent === true,
  };
}

/**
 * The callable's `report` (or null when there is none / the call failed) →
 * the screen's numbers. Missing rates fall back to the ratios Flutter derives;
 * every rate is clamped to 0…1; classes newest first, undated last.
 */
export function analyticsFromReport(report: unknown): ProgressAnalytics {
  if (!report || typeof report !== "object" || Array.isArray(report)) return EMPTY_ANALYTICS;
  const r = report as Data;
  const metrics = asMap(r.metrics);
  const rates = asMap(r.rates);
  const averages = asMap(r.averages);

  const scheduledClasses = asInt(metrics.scheduled_classes);
  const attendedClasses = asInt(metrics.attended_classes);
  const lateClasses = asInt(metrics.late_classes);
  const onTimeClasses = asInt(metrics.on_time_classes);

  const attendanceRate = asDouble(rates.attendance_rate) ?? (scheduledClasses > 0 ? attendedClasses / scheduledClasses : 0);
  const punctualityRate = asDouble(rates.punctuality_rate) ?? (attendedClasses > 0 ? onTimeClasses / attendedClasses : 0);
  const lateRate = asDouble(rates.late_rate) ?? (attendedClasses > 0 ? lateClasses / attendedClasses : 0);

  const classes = Array.isArray(r.shift_breakdown) ? r.shift_breakdown.map(classFromBreakdown) : [];
  classes.sort((a, b) => (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0));

  return {
    hasReport: true,
    classes,
    scheduledClasses,
    attendedClasses,
    absentClasses: asInt(metrics.absent_classes),
    lateClasses,
    onTimeClasses,
    arrivedBeforeStartClasses: asInt(metrics.arrived_before_start_classes),
    teacherAbsentIncidents: asInt(metrics.student_present_teacher_absent_classes),
    joinsBeforeStartEvents: asInt(metrics.total_joins_before_start_events),
    totalPresenceMinutes: asDouble(metrics.total_student_presence_minutes) ?? 0,
    totalOverlapMinutes: asDouble(metrics.total_teacher_overlap_minutes) ?? 0,
    attendanceRate: clamp01(attendanceRate),
    punctualityRate: clamp01(punctualityRate),
    lateRate: clamp01(lateRate),
    presenceCoverageRate: clamp01(asDouble(rates.presence_coverage_rate) ?? 0),
    teacherOverlapRate: clamp01(asDouble(rates.teacher_overlap_rate) ?? 0),
    averageJoinOffsetMinutes: asDouble(averages.average_join_offset_minutes) ?? 0,
  };
}

/**
 * `ParentService.getStudentAttendanceReport` after the call returned: the
 * `report` map when `success == true`, else null. (A thrown call is also null —
 * the screen then shows "No attendance analytics yet".)
 */
export function reportFromCallable(raw: unknown): Data | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const data = raw as Data;
  if (data.success !== true) return null;
  const report = data.report;
  return report && typeof report === "object" && !Array.isArray(report) ? (report as Data) : null;
}

/** The callable payload Flutter sends: no referenceDate, so the current period. */
export function reportRequest(studentId: string, period: ProgressPeriod, forceRefresh: boolean) {
  return { studentId: studentId.trim(), periodType: period, forceRefresh };
}

/** The header name: first + last from the signed-in user's record, else "Student". */
export function progressDisplayName(record: Data | null | undefined) {
  const first = String(record?.first_name ?? "").trim();
  const last = String(record?.last_name ?? "").trim();
  const full = `${first} ${last}`.trim();
  return full || "Student";
}

// ─── Texts ─────────────────────────────────────────────────────────────────

/** The only strings Flutter localizes on this screen (app_en.arb / app_fr.arb). */
export function progressLocalizedText(fr: boolean) {
  return fr
    ? { yourClassTime: "Votre temps de classe", attendance: "Présence", weekly: "Hebdomadaire", monthly: "Mensuel", hours: (h: string) => `${h} h` }
    : { yourClassTime: "Your class time", attendance: "Attendance", weekly: "Weekly", monthly: "Monthly", hours: (h: string) => `${h} h` };
}

/** `toStringAsFixed(1)`. */
export const fixed1 = (value: number) => value.toFixed(1);

/** `'${(rate * 100).round()}%'`. */
export const percent = (rate: number) => `${dartRound(rate * 100)}%`;

/** `_formatClassHours`: minutes → "{hours} h" with one decimal. */
export function classHours(minutes: number, fr: boolean) {
  return progressLocalizedText(fr).hours(fixed1(minutes / 60));
}

export type StatusStyle = { label: string; bg: string; fg: string; dot: string };

/** `_statusStyle`. */
export function statusStyle(status: ClassStatus): StatusStyle {
  switch (status) {
    case "attended":
      return { label: "Attended", bg: "#DCFCE7", fg: "#166534", dot: "#16A34A" };
    case "late":
      return { label: "Late", bg: "#FEF3C7", fg: "#92400E", dot: "#F59E0B" };
    case "leftEarly":
      return { label: "Left early", bg: "#FEF3C7", fg: "#92400E", dot: "#F97316" };
    case "missed":
      return { label: "Missed", bg: "#FEE2E2", fg: "#B91C1C", dot: "#EF4444" };
    case "cancelled":
      return { label: "Cancelled", bg: "#F1F5F9", fg: "#64748B", dot: "#94A3B8" };
  }
}

/** `_classDetailLine`. */
export function classDetailLine(c: Pick<ClassAttendance, "status" | "joinOffsetMinutes" | "presenceMinutes">) {
  switch (c.status) {
    case "attended":
    case "late": {
      if (c.joinOffsetMinutes === null) return "Joined";
      const m = dartRound(c.joinOffsetMinutes);
      if (m > 0) return `Joined ${m} min late`;
      if (m < 0) return `Joined ${Math.abs(m)} min early`;
      return "Joined on time";
    }
    case "leftEarly": {
      const m = dartRound(c.presenceMinutes);
      return `Joined ${m < 1 ? 1 : m} min, left early`;
    }
    case "missed":
      return "Did not join";
    case "cancelled":
      return "";
  }
}

/** `_fmtMins`. */
export function fmtMins(minutes: number) {
  const rounded = dartRound(minutes);
  const total = rounded < 0 ? 0 : rounded;
  if (total < 60) return `${total} min`;
  const h = Math.floor(total / 60);
  const min = total % 60;
  return min === 0 ? `${h} h` : `${h} h ${min} min`;
}

export const classTitle = (subject: string) => (subject === "" ? "Class" : subject);

// ─── Dates (DateFormat, en_US) ─────────────────────────────────────────────

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** `DateFormat.jm()` in en_US: "h:mm a" with the narrow no-break space CLDR uses. */
export function jm(d: Date) {
  const hour = d.getHours() % 12 || 12;
  return `${hour}:${String(d.getMinutes()).padStart(2, "0")} ${d.getHours() < 12 ? "AM" : "PM"}`;
}

/** `tm` in the sheet: a time, or an em dash. */
export const timeOrDash = (d: Date | null) => (d ? jm(d) : "—");

/** The row's second line: "EEE, MMM d · <jm>" then the detail line, joined by " · ". */
export function classRowSubtitle(c: ClassAttendance) {
  const when = c.start ? `${WEEKDAYS[c.start.getDay()].slice(0, 3)}, ${MONTHS[c.start.getMonth()].slice(0, 3)} ${c.start.getDate()} · ${jm(c.start)}` : "";
  const detail = classDetailLine(c);
  return [when, ...(detail ? [detail] : [])].join(" · ");
}

/** The sheet's header: "EEEE, MMMM d · start – end". */
export function classSheetHeader(c: Pick<ClassAttendance, "start" | "end">) {
  if (!c.start) return "";
  return `${WEEKDAYS[c.start.getDay()]}, ${MONTHS[c.start.getMonth()]} ${c.start.getDate()} · ${timeOrDash(c.start)}${c.end ? ` – ${timeOrDash(c.end)}` : ""}`;
}

/** The note under several sessions. */
export function rejoinNote(sessionCount: number) {
  if (sessionCount <= 1) return "";
  return sessionCount === 2 ? "Left and rejoined once" : `Left and rejoined ${sessionCount - 1} times`;
}

/** The "Additional Information" rows, in Flutter's order. */
export function additionalRows(a: ProgressAnalytics): [string, string][] {
  return [
    ["Arrived before start (classes)", String(a.arrivedBeforeStartClasses)],
    ["Joined before start (events)", String(a.joinsBeforeStartEvents)],
    ["Student present / teacher absent", String(a.teacherAbsentIncidents)],
    ["Average join offset", `${fixed1(a.averageJoinOffsetMinutes)} min`],
    ["Presence coverage", percent(a.presenceCoverageRate)],
    ["Teacher overlap", percent(a.teacherOverlapRate)],
    ["Total presence minutes", fixed1(a.totalPresenceMinutes)],
    ["Teacher overlap minutes", fixed1(a.totalOverlapMinutes)],
    ["Late rate", percent(a.lateRate)],
  ];
}

export type TopMetric = { label: string; value: string; helper: string; color: string };

/** The three tiles at the top, in Flutter's order. */
export function topMetrics(a: ProgressAnalytics, period: ProgressPeriod, fr: boolean): TopMetric[] {
  const words = progressLocalizedText(fr);
  return [
    { label: words.yourClassTime, value: classHours(a.totalPresenceMinutes, fr), helper: period === "weekly" ? words.weekly : words.monthly, color: "#7C3AED" },
    { label: words.attendance, value: percent(a.attendanceRate), helper: `${a.attendedClasses}/${a.scheduledClasses} classes`, color: "#0E72ED" },
    { label: "On Time", value: percent(a.punctualityRate), helper: `${a.onTimeClasses}/${a.attendedClasses} attended`, color: "#16A34A" },
  ];
}

/** "Class Status Breakdown", in Flutter's order. */
export function statusBreakdown(a: ProgressAnalytics): { label: string; value: string; color: string }[] {
  return [
    { label: "On time", value: String(a.onTimeClasses), color: "#16A34A" },
    { label: "Late", value: String(a.lateClasses), color: "#F59E0B" },
    { label: "Absent", value: String(a.absentClasses), color: "#DC2626" },
    { label: "Attended", value: String(a.attendedClasses), color: "#2563EB" },
  ];
}
