/**
 * Admin home (the dashboard admins land on): pure logic only, so it runs under
 * node:test. Firestore reads and writes live in
 * components/admin-embed/admin-home/adminHomeIo.ts.
 *
 * Mirrors, line by line:
 * - lib/features/dashboard/screens/admin_dashboard_screen.dart (welcome header,
 *   scheduled work + leader attendance cards)
 * - lib/features/dashboard/widgets/admin_cards/admin_action_cards.dart
 * - lib/features/dashboard/widgets/admin_cards/announcements_admin_card.dart
 * - lib/features/dashboard/services/leader_attendance_service.dart
 * - lib/core/models/announcement.dart (announcementDraftProblem)
 */
import type { ShiftCategory } from "./shifts.ts";
import { ANNOUNCEMENT_BODY_MAX, ANNOUNCEMENT_ROLES, ANNOUNCEMENT_TITLE_MAX, isActiveAnnouncement, type Announcement, type AnnouncementRole } from "./announcements.ts";

type Data = Record<string, unknown>;

// ─── Talking to the Flutter page around the frame ─────────────────────────

/** `source` of every message this page posts to the Flutter frame. */
export const ADMIN_HOME_MESSAGE_SOURCE = "alluwal-admin-home";

/**
 * The dashboard sections the home cards open, by the Flutter dashboard's
 * screen index (the `onNavigate(index)` calls in the Dart cards).
 */
export const ADMIN_HOME_SCREENS = {
  shifts: 3,
  timeClock: 6,
  timesheetReview: 7,
  tasks: 11,
  studentApplicants: 16,
  teacherApplicants: 17,
  allSubmissions: 24,
  publicSiteCms: 28,
} as const;

const KNOWN_SCREENS = new Set<number>(Object.values(ADMIN_HOME_SCREENS));

/** The message that asks the Flutter dashboard to switch its sidebar to `screenIndex`. */
export function navigateMessage(frame: string, screenIndex: number): { source: string; frame: string; type: "navigate"; screenIndex: number } | null {
  if (!frame || !KNOWN_SCREENS.has(screenIndex)) return null;
  return { source: ADMIN_HOME_MESSAGE_SOURCE, frame, type: "navigate", screenIndex };
}

// ─── Dart value helpers ────────────────────────────────────────────────────

type TimestampLike = { toDate: () => Date; seconds?: number; nanoseconds?: number };

function isTimestamp(value: unknown): value is TimestampLike {
  return !!value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function";
}

/** A Firestore Timestamp as a Date (Dart `value is Timestamp ? value.toDate() : null`). */
export function timestampDate(value: unknown): Date | null {
  if (!isTimestamp(value)) return null;
  const date = value.toDate();
  return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
}

/** LeaderAttendanceService._dateFrom: a Timestamp or a DateTime. */
function dateFrom(value: unknown): Date | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  return timestampDate(value);
}

/** Dart's `(value ?? '').toString()`. */
export function dartString(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : String(value);
  if (typeof value === "boolean") return String(value);
  if (isTimestamp(value) && typeof value.seconds === "number") return `Timestamp(seconds=${value.seconds}, nanoseconds=${value.nanoseconds ?? 0})`;
  if (Array.isArray(value)) return `[${value.map(dartString).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as Data)
      .map(([k, v]) => `${k}: ${dartString(v)}`)
      .join(", ")}}`;
  }
  return String(value);
}

/** Dart's `a ?? b ?? c`: the first value that is not null. */
function firstSet(...values: unknown[]): unknown {
  for (const value of values) if (value !== null && value !== undefined) return value;
  return undefined;
}

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/** `date.toString().split(' ').first` in Dart: the local calendar day, yyyy-MM-dd. */
export function dartDayLabel(date: Date | null): string {
  if (!date) return "";
  return `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

const EN_MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** intl's DateFormat('h:mm a') (always en_US in the Flutter app). */
export function formatHourMinute(date: Date): string {
  const hours = date.getHours();
  const h12 = hours % 12 === 0 ? 12 : hours % 12;
  return `${h12}:${pad(date.getMinutes())} ${hours < 12 ? "AM" : "PM"}`;
}

/** intl's DateFormat('MMM d, h:mm a'). */
export function formatMonthDayTime(date: Date): string {
  return `${EN_MONTHS[date.getMonth()]} ${date.getDate()}, ${formatHourMinute(date)}`;
}

// ─── Welcome header ────────────────────────────────────────────────────────

/** UserRoleService.getRoleDisplayName. */
export function roleDisplayName(role: string | null | undefined): string {
  switch ((role ?? "").toLowerCase()) {
    case "admin":
      return "Administrator";
    case "super_admin":
      return "Super Administrator";
    case "teacher":
      return "Teacher";
    case "student":
      return "Student";
    case "parent":
      return "Parent";
    case "circle_member":
      return "Member";
    default:
      return "User";
  }
}

/** _getRoleGradient (only plain "admin" has its own colours). */
export function roleGradient(role: string | null | undefined): [string, string] {
  switch ((role ?? "").toLowerCase()) {
    case "admin":
      return ["#667EEA", "#764BA2"];
    case "teacher":
      return ["#4FACFE", "#00F2FE"];
    case "student":
      return ["#43E97B", "#38F9D7"];
    case "parent":
      return ["#FA709A", "#FEE140"];
    default:
      return ["#6C757D", "#495057"];
  }
}

/** _getWelcomeMessage. */
export function roleWelcomeMessage(role: string | null | undefined): string {
  switch ((role ?? "").toLowerCase()) {
    case "admin":
      return "Manage your educational institution with powerful admin tools.";
    case "teacher":
      return "Inspire and educate your students with our teaching platform.";
    case "student":
      return "Continue your learning journey and track your progress.";
    case "parent":
      return "Stay connected with your child's educational progress.";
    default:
      return "Welcome to Alluwal Education Hub.";
  }
}

/** Whether the header shows the admin shield (`_getRoleIcon`); other roles get a person. */
export function roleIconIsAdmin(role: string | null | undefined): boolean {
  return (role ?? "").toLowerCase() === "admin";
}

/** _getGreeting. */
export function greetingFor(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  if (hour < 21) return "Good evening";
  return "Good night";
}

/** Desktop header: `userData?['first_name'] ?? 'User'`. */
export function desktopFirstName(userData: Data | null | undefined): string {
  return dartString(firstSet(userData?.first_name, "User"));
}

/** Narrow header: `userData?['first_name'] ?? userData?['name'] ?? 'Admin'`. */
export function mobileFirstName(userData: Data | null | undefined): string {
  return dartString(firstSet(userData?.first_name, userData?.name, "Admin"));
}

/** `_isMobile`: the screen is narrower than 600 logical pixels. */
export const ADMIN_HOME_MOBILE_BREAKPOINT = 600;

// ─── Action cards ──────────────────────────────────────────────────────────

export const ACTION_CARD_LIMIT = 5;
/** OverdueTasksCard reads 20 past-due tasks, then keeps 5 that are not done. */
export const OVERDUE_TASKS_READ_LIMIT = 20;
/** ApplicantsToReviewCard reads 20 of each kind, then shows 5. */
export const APPLICANTS_READ_LIMIT = 20;

/** PendingTimesheetsCard row: student (or subject), then the date. */
export function pendingTimesheetLine(data: Data): string {
  const student = dartString(firstSet(data.student_name, data.subject, ""));
  const date = dartString(firstSet(data.date, ""));
  return `${student || "Pending"}${date ? ` • ${date}` : ""}`;
}

/** OverdueTasksCard: the first five past-due tasks whose status does not mention "done". */
export function overdueTaskLines(docs: Data[], limit = ACTION_CARD_LIMIT): string[] {
  return docs
    .filter((data) => !dartString(firstSet(data.status, "")).toLowerCase().includes("done"))
    .slice(0, limit)
    .map((data) => {
      const title = dartString(firstSet(data.title, "Task"));
      const due = dartDayLabel(timestampDate(data.dueDate));
      return due ? `${title} • Due ${due}` : title;
    });
}

/** RecentSubmissionsCard row: the form title, then the submission day. */
export function submissionLine(data: Data): string {
  const title = dartString(firstSet(data.formTitle, data.form_title, data.title, "Form"));
  const day = dartDayLabel(timestampDate(data.submittedAt));
  return `${title || "Form"}${day ? ` • ${day}` : ""}`;
}

/** UpcomingShiftsCard row: first student, subject, start day. */
export function upcomingShiftLine(data: Data): string {
  const subject = dartString(firstSet(data.subject_display_name, data.subject, ""));
  const students = Array.isArray(data.student_names) ? data.student_names : [];
  const firstStudent = students.length > 0 ? dartString(students[0]) : "";
  const start = dartDayLabel(timestampDate(data.shift_start));
  return `${firstStudent || "Shift"}${subject ? ` • ${subject}` : ""}${start ? ` • ${start}` : ""}`;
}

function nested(data: Data, key: string): Data | null {
  const value = data[key];
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : null;
}

/** ApplicantsToReviewCard (students): newest metadata.submittedAt first, undated last, five shown. */
export function studentApplicantLines(docs: Data[], limit = ACTION_CARD_LIMIT): string[] {
  const submitted = (data: Data) => timestampDate(nested(data, "metadata")?.submittedAt);
  return [...docs]
    .sort((a, b) => {
      const aDate = submitted(a);
      const bDate = submitted(b);
      if (!aDate && !bDate) return 0;
      if (!aDate) return 1;
      if (!bDate) return -1;
      return bDate.getTime() - aDate.getTime();
    })
    .slice(0, limit)
    .map((data) => {
      const subject = dartString(firstSet(data.programTitle, data.subject, ""));
      const student = dartString(firstSet(nested(data, "student")?.name, data.studentName, ""));
      return `${student || "Student"}${subject ? ` • ${subject}` : ""}`;
    });
}

/** ApplicantsToReviewCard (teachers): full name, else email, else "Applicant". */
export function teacherApplicantLine(data: Data): string {
  const first = dartString(firstSet(data.first_name, data.firstName, ""));
  const last = dartString(firstSet(data.last_name, data.lastName, ""));
  const email = dartString(firstSet(data.email, ""));
  const name = [first, last].filter((part) => part !== "").join(" ").trim();
  return name || email || "Applicant";
}

// ─── Leader attendance (LeaderAttendanceService) ───────────────────────────

export const LEADER_LATE_TOLERANCE_MS = 5 * 60 * 1000;

export type LeaderLiveState = "working" | "lateNow" | "awaitingClockIn" | "scheduledLater" | "offDuty";

export type LeaderShift = { id: string; leaderId: string; leaderName: string; start: Date; end: Date };
export type LeaderTimesheet = { shiftId: string; clockIn: Date | null; clockOut: Date | null; clockInStatus: string | null };

export type LeaderSummary = {
  leaderId: string;
  leaderName: string;
  scheduledShifts: number;
  completedShifts: number;
  absences: number;
  lateClockIns: number;
  liveState: LeaderLiveState;
  relevantShiftStart: Date | null;
  relevantShiftEnd: Date | null;
};

/** The calendar month around `now`, local time: [start, end). */
export function leaderMonthRange(now: Date): { start: Date; end: Date } {
  return { start: new Date(now.getFullYear(), now.getMonth(), 1), end: new Date(now.getFullYear(), now.getMonth() + 1, 1) };
}

/**
 * The `shift_category` values of leader duties: every ShiftCategory except
 * teaching (lib/features/shift_management/enums/shift_enums.dart). The month
 * read asks Firestore for these only (`shift_category in [...]`) instead of
 * every class of the month; `leaderShiftFromDoc` still applies the full rule.
 * Indexes: teaching_shifts and teaching_shifts_archive on
 * (shift_category, shift_start).
 */
export const LEADER_SHIFT_CATEGORIES = ["leadership", "meeting", "training"] as const satisfies readonly Exclude<ShiftCategory, "teaching">[];

/**
 * Whether a class document passes the month read's `shift_category in
 * LEADER_SHIFT_CATEGORIES` filter (Firestore `in` is exact equality on the
 * stored value; a missing field never matches).
 */
export function matchesLeaderCategoryFilter(data: Data): boolean {
  return typeof data.shift_category === "string" && (LEADER_SHIFT_CATEGORIES as readonly string[]).includes(data.shift_category);
}

/**
 * A class document as a leader duty, or null for teaching classes, cancelled
 * ones and rows missing a leader or times. Classes store their kind in
 * `shift_category` (`category` is a fallback nothing writes).
 */
export function leaderShiftFromDoc(id: string, data: Data): LeaderShift | null {
  const rawCategory = firstSet(data.shift_category, data.category);
  const category = rawCategory === undefined ? "teaching" : dartString(rawCategory).trim();
  const status = data.status === null || data.status === undefined ? null : dartString(data.status);
  if (!category || category === "teaching" || status === "cancelled") return null;
  const leaderId = data.teacher_id === null || data.teacher_id === undefined ? "" : dartString(data.teacher_id).trim();
  const start = dateFrom(data.shift_start);
  const end = dateFrom(data.shift_end);
  if (!leaderId || !start || !end) return null;
  const rawName = firstSet(data.teacher_name, data.teacherName);
  const name = rawName === undefined ? "" : dartString(rawName).trim();
  return { id, leaderId, leaderName: name || leaderId, start, end };
}

/** A timesheet_entries row for a leader duty, or null without a shift_id. */
export function leaderTimesheetFromDoc(data: Data): LeaderTimesheet | null {
  const shiftId = data.shift_id === null || data.shift_id === undefined ? "" : dartString(data.shift_id);
  if (!shiftId) return null;
  return {
    shiftId,
    clockIn: dateFrom(firstSet(data.clock_in_timestamp, data.clock_in_time)),
    clockOut: dateFrom(firstSet(data.clock_out_timestamp, data.clock_out_time)),
    clockInStatus: data.clock_in_status === null || data.clock_in_status === undefined ? null : dartString(data.clock_in_status),
  };
}

const SEVERITY: Record<LeaderLiveState, number> = { lateNow: 5, awaitingClockIn: 4, working: 3, scheduledLater: 2, offDuty: 1 };

/** LeaderAttendanceService.summarize. */
export function summarizeLeaders(shifts: LeaderShift[], timesheets: LeaderTimesheet[], at: Date): LeaderSummary[] {
  const now = at.getTime();
  const byShift = new Map<string, LeaderTimesheet[]>();
  for (const row of timesheets) {
    const list = byShift.get(row.shiftId) ?? [];
    list.push(row);
    byShift.set(row.shiftId, list);
  }
  const byLeader = new Map<string, LeaderShift[]>();
  for (const shift of shifts) {
    const list = byLeader.get(shift.leaderId) ?? [];
    list.push(shift);
    byLeader.set(shift.leaderId, list);
  }

  const summaries: LeaderSummary[] = [];
  for (const [leaderId, list] of byLeader) {
    const leaderShifts = [...list].sort((a, b) => a.start.getTime() - b.start.getTime());
    let completed = 0;
    let absences = 0;
    let late = 0;
    let working: LeaderShift | null = null;
    let lateShift: LeaderShift | null = null;
    let awaiting: LeaderShift | null = null;
    let next: LeaderShift | null = null;

    for (const shift of leaderShifts) {
      const rows = byShift.get(shift.id) ?? [];
      const clockIns = rows.filter((row) => row.clockIn).sort((a, b) => a.clockIn!.getTime() - b.clockIn!.getTime());
      const firstClockIn = clockIns[0] ?? null;
      const hasOpenClock = rows.some((row) => row.clockIn && !row.clockOut);
      const hasClockOut = rows.some((row) => row.clockOut);
      const start = shift.start.getTime();
      const end = shift.end.getTime();

      if (firstClockIn && (firstClockIn.clockInStatus === "late" || firstClockIn.clockIn!.getTime() > start + LEADER_LATE_TOLERANCE_MS)) late++;
      if (hasClockOut) completed++;
      if (now >= end && !firstClockIn) absences++;

      const isCurrent = now >= start && now < end;
      if (hasOpenClock && isCurrent) {
        working = shift;
      } else if (isCurrent && !firstClockIn) {
        if (now > start + LEADER_LATE_TOLERANCE_MS) lateShift = shift;
        else awaiting = shift;
      } else if (start > now && (!next || start < next.start.getTime())) {
        next = shift;
      }
    }

    const relevant = working ?? lateShift ?? awaiting ?? next;
    const liveState: LeaderLiveState = working ? "working" : lateShift ? "lateNow" : awaiting ? "awaitingClockIn" : next ? "scheduledLater" : "offDuty";
    summaries.push({
      leaderId,
      leaderName: leaderShifts[0].leaderName,
      scheduledShifts: leaderShifts.length,
      completedShifts: completed,
      absences,
      lateClockIns: late,
      liveState,
      relevantShiftStart: relevant?.start ?? null,
      relevantShiftEnd: relevant?.end ?? null,
    });
  }

  return summaries.sort((a, b) => {
    const severity = SEVERITY[b.liveState] - SEVERITY[a.liveState];
    if (severity !== 0) return severity;
    const an = a.leaderName.toLowerCase();
    const bn = b.leaderName.toLowerCase();
    return an < bn ? -1 : an > bn ? 1 : 0;
  });
}

/** The signed-in admin's own row for "Scheduled work", or zeros when they have no duties. */
export function myLeaderMetrics(summaries: LeaderSummary[], uid: string): LeaderSummary {
  return (
    summaries.find((summary) => summary.leaderId === uid) ?? {
      leaderId: uid,
      leaderName: "",
      scheduledShifts: 0,
      completedShifts: 0,
      absences: 0,
      lateClockIns: 0,
      liveState: "offDuty",
      relevantShiftStart: null,
      relevantShiftEnd: null,
    }
  );
}

export const LEADER_STATE_LABELS: Record<LeaderLiveState, string> = {
  working: "Working now",
  lateNow: "Late now",
  awaitingClockIn: "Awaiting clock-in",
  scheduledLater: "Scheduled later",
  offDuty: "Off duty",
};

export const LEADER_STATE_COLORS: Record<LeaderLiveState, string> = {
  working: "#10B981",
  lateNow: "#EF4444",
  awaitingClockIn: "#F59E0B",
  scheduledLater: "#0386FF",
  offDuty: "#6B7280",
};

/** The line under a leader's name: until when they work, their next/current duty, or none left. */
export function leaderScheduleLine(summary: LeaderSummary): { key: "until" | "shiftAt" | "none"; time: string } {
  if (summary.liveState === "working" && summary.relevantShiftEnd) return { key: "until", time: formatHourMinute(summary.relevantShiftEnd) };
  if (summary.relevantShiftStart) return { key: "shiftAt", time: formatMonthDayTime(summary.relevantShiftStart) };
  return { key: "none", time: "" };
}

/** _initials. */
export function leaderInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter((part) => part.length > 0);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0][0].toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

/** Metric tile width in the Scheduled work card (Wrap of 2 or 4, clamped to 120–260). */
export function leaderTileWidth(cardWidth: number): number {
  const narrow = cardWidth < 560;
  const width = narrow ? (cardWidth - 12) / 2 : (cardWidth - 36) / 4;
  return Math.min(260, Math.max(120, width));
}

// ─── Announcements ─────────────────────────────────────────────────────────

/** Admins read the newest 20 published announcements (AnnouncementService.fetchAllPublished). */
export const ADMIN_ANNOUNCEMENTS_LIMIT = 20;

/** AnnouncementTile folds a message past 220 characters or with 4+ line breaks. */
export function isLongAnnouncement(body: string): boolean {
  return body.length > 220 || (body.match(/\n/g)?.length ?? 0) >= 4;
}

export type AnnouncementDraftProblem = "titleMissing" | "titleTooLong" | "bodyMissing" | "bodyTooLong" | "noAudience";

/** announcementDraftProblem in Dart. */
export function announcementDraftProblem(title: string, body: string, audience: Iterable<string>): AnnouncementDraftProblem | null {
  const cleanTitle = title.trim();
  const cleanBody = body.trim();
  if (!cleanTitle) return "titleMissing";
  if (cleanTitle.length > ANNOUNCEMENT_TITLE_MAX) return "titleTooLong";
  if (!cleanBody) return "bodyMissing";
  if (cleanBody.length > ANNOUNCEMENT_BODY_MAX) return "bodyTooLong";
  const roles = ANNOUNCEMENT_ROLES as readonly string[];
  if (![...audience].some((role) => roles.includes(role))) return "noAudience";
  return null;
}

export const AUDIENCE_LABELS: Record<AnnouncementRole, string> = {
  teacher: "Teachers",
  student: "Students",
  parent: "Parents",
  admin: "Admins",
};

export type AnnouncementFact = { kind: "everyone" } | { kind: "audience"; roles: AnnouncementRole[] } | { kind: "pinned" } | { kind: "shownUntil"; date: Date } | { kind: "ended"; date: Date };

/** The chips under an announcement on the admin card: who, pinned, until when. */
export function announcementFacts(item: Announcement, now: Date): AnnouncementFact[] {
  const everyone = ANNOUNCEMENT_ROLES.every((role) => item.audience.includes(role));
  const facts: AnnouncementFact[] = [everyone ? { kind: "everyone" } : { kind: "audience", roles: item.audience }];
  if (item.pinned) facts.push({ kind: "pinned" });
  if (item.expiresAt) facts.push(isActiveAnnouncement(item, now) ? { kind: "shownUntil", date: item.expiresAt } : { kind: "ended", date: item.expiresAt });
  return facts;
}

/** "Show until" keeps the announcement up through the whole chosen day (23:59:59 local). */
export function endOfChosenDay(isoDay: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDay);
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 23, 59, 59);
}

/** The date picker's bounds and starting day: today … today + 366 days, opening a week out. */
export function showUntilBounds(now: Date): { min: string; max: string; initial: string } {
  const day = (offset: number) => dartDayLabel(new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  return { min: day(0), max: day(366), initial: day(7) };
}

/** The author name AnnouncementService.create stores: first and last name, trimmed. */
export function announcementAuthorName(userData: Data | null | undefined): string {
  return [dartString(firstSet(userData?.first_name, "")).trim(), dartString(firstSet(userData?.last_name, "")).trim()].filter((part) => part !== "").join(" ");
}

/**
 * The announcement fields AnnouncementService.create writes, minus the two
 * server timestamps the caller adds. Audience keeps the canonical role order.
 */
export function announcementCreateFields(input: { title: string; body: string; audience: Iterable<string>; pinned: boolean; expiresAt: Date | null; sendPush: boolean; uid: string; authorName: string }) {
  const chosen = new Set(input.audience);
  return {
    title: input.title.trim(),
    body: input.body.trim(),
    audience: ANNOUNCEMENT_ROLES.filter((role) => chosen.has(role)),
    pinned: input.pinned,
    expires_at: input.expiresAt,
    send_push: input.sendPush,
    status: "published" as const,
    created_by: input.uid,
    created_by_name: input.authorName,
  };
}
