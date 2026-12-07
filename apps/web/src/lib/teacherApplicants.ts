/**
 * Teacher applicants (admin). The data rules of the Flutter screen
 * lib/features/teacher_applications/screens/teacher_application_management_screen.dart
 * and its model lib/features/website/models/teacher_application.dart, kept
 * free of Firebase so they can be tested. Inventory IDs (TA-xxx) refer to
 * docs/migrations/admin-teacher-applicants/INVENTORY.md.
 */

export type TeacherStatusFilter = "All" | "Pending" | "Reviewed" | "Approved" | "Rejected";
export type TeacherStatusAction = Exclude<TeacherStatusFilter, "All">;

/** TA-010: the filter chips, in the Flutter order. Pending is the default. */
export const TEACHER_STATUS_FILTERS: TeacherStatusFilter[] = ["All", "Pending", "Reviewed", "Approved", "Rejected"];
export const DEFAULT_TEACHER_STATUS_FILTER: TeacherStatusFilter = "Pending";

/** TA-031: the row menu, in the Flutter order. */
export const TEACHER_STATUS_ACTIONS: { value: TeacherStatusAction; label: string }[] = [
  { value: "Reviewed", label: "Mark As Reviewed" },
  { value: "Approved", label: "Approve" },
  { value: "Rejected", label: "Reject" },
  { value: "Pending", label: "Mark As Pending" },
];

export type TeacherApplicationRow = {
  id: string;
  firstName: string;
  lastName: string;
  fullName: string;
  email: string;
  phoneNumber: string;
  currentLocation: string;
  gender: string;
  nationality: string;
  currentStatus: string;
  teachingPrograms: string[];
  /** null when the document has no english_subjects field. */
  englishSubjects: string[] | null;
  languages: string[];
  timeDiscipline: string;
  scheduleBalance: string;
  /** null when the field is missing (Flutter hides the row). */
  tajwidLevel: string | null;
  quranMemorization: string | null;
  arabicProficiency: string | null;
  interestReason: string;
  electricityAccess: string;
  teachingComfort: string;
  availabilityStart: string;
  teachingDevice: string;
  internetAccess: string;
  status: string;
  submittedAt: Date;
};

type Data = Record<string, unknown>;

/** Firestore Timestamp-like: anything with toDate(). */
type TimestampLike = { toDate: () => Date };

function isTimestampLike(value: unknown): value is TimestampLike {
  return typeof value === "object" && value !== null && typeof (value as TimestampLike).toDate === "function";
}

function str(value: unknown): string {
  if (value === null || value === undefined) return "";
  return String(value);
}

function optionalStr(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return String(value);
}

function list(value: unknown): string[] {
  return Array.isArray(value) ? value.map((item) => String(item)) : [];
}

/** Model _parseDateTime: Timestamp, or an ISO string; anything else is null. */
export function parseApplicationDate(value: unknown): Date | null {
  if (value === null || value === undefined) return null;
  if (isTimestampLike(value)) return value.toDate();
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/**
 * TeacherApplication.fromFirestore: snake_case first, camelCase fallback;
 * status defaults to "pending"; a missing/unreadable submitted date becomes
 * "now", exactly as the model does.
 */
export function normalizeTeacherApplication(id: string, data: Data, now: Date = new Date()): TeacherApplicationRow {
  const firstName = str(data.first_name ?? data.firstName);
  const lastName = str(data.last_name ?? data.lastName);
  const english = data.english_subjects ?? data.englishSubjects;
  return {
    id,
    firstName,
    lastName,
    fullName: `${firstName} ${lastName}`,
    email: str(data.email),
    phoneNumber: str(data.phone_number ?? data.phoneNumber),
    currentLocation: str(data.current_location ?? data.currentLocation),
    gender: str(data.gender),
    nationality: str(data.nationality),
    currentStatus: str(data.current_status ?? data.currentStatus),
    teachingPrograms: list(data.teaching_programs ?? data.teachingPrograms),
    englishSubjects: english === null || english === undefined ? null : list(english),
    languages: list(data.languages),
    timeDiscipline: str(data.time_discipline ?? data.timeDiscipline),
    scheduleBalance: str(data.schedule_balance ?? data.scheduleBalance),
    tajwidLevel: optionalStr(data.tajwid_level ?? data.tajwidLevel),
    quranMemorization: optionalStr(data.quran_memorization ?? data.quranMemorization),
    arabicProficiency: optionalStr(data.arabic_proficiency ?? data.arabicProficiency),
    interestReason: str(data.interest_reason ?? data.interestReason),
    electricityAccess: str(data.electricity_access ?? data.electricityAccess),
    teachingComfort: str(data.teaching_comfort ?? data.teachingComfort),
    availabilityStart: str(data.availability_start ?? data.availabilityStart),
    teachingDevice: str(data.teaching_device ?? data.teachingDevice),
    internetAccess: str(data.internet_access ?? data.internetAccess),
    status: data.status === null || data.status === undefined ? "pending" : String(data.status),
    submittedAt: parseApplicationDate(data.submitted_at ?? data.submittedAt) ?? now,
  };
}

/** TA-071: the Islamic Studies block shows only for this exact program id. */
export function isIslamicStudiesProgram(app: Pick<TeacherApplicationRow, "teachingPrograms">) {
  return app.teachingPrograms.includes("islamic_studies");
}

/** "yyyy-mm-dd" from a date input, read as local midnight. */
function localDay(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  return new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
}

export type DateRange = { start: string; end: string } | null;

/**
 * TA-010/TA-020: status match is case-insensitive ("pending" and "Pending"
 * both sit under Pending). The date range keeps whole days: from the start
 * day's midnight to the end of the end day, local time.
 */
export function filterTeacherApplications(
  apps: TeacherApplicationRow[],
  filter: TeacherStatusFilter,
  range: DateRange,
): TeacherApplicationRow[] {
  const byStatus =
    filter === "All" ? [...apps] : apps.filter((app) => app.status.toLowerCase() === filter.toLowerCase());
  if (!range) return byStatus;
  const start = localDay(range.start);
  const endDay = localDay(range.end);
  if (!start || !endDay) return byStatus;
  const endExclusive = new Date(endDay.getFullYear(), endDay.getMonth(), endDay.getDate() + 1);
  return byStatus.filter((app) => app.submittedAt >= start && app.submittedAt < endExclusive);
}

/** TA-030: status pill colour, same buckets as the Flutter grid. */
export function statusTone(status: string): "pending" | "reviewed" | "approved" | "rejected" | "other" {
  switch (status.toLowerCase()) {
    case "pending":
      return "pending";
    case "reviewed":
      return "reviewed";
    case "approved":
      return "approved";
    case "rejected":
      return "rejected";
    default:
      return "other";
  }
}

/** The status-change write (TA-031/TA-041), field for field. */
export function statusUpdateFields(newStatus: TeacherStatusAction, reviewerUid: string, serverTime: unknown, notes?: string) {
  return {
    status: newStatus,
    reviewed_by: reviewerUid,
    reviewed_at: serverTime,
    ...(notes && notes.length > 0 ? { review_notes: notes } : {}),
  };
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

/** DateFormat('yyyy-MM-dd HH:mm:ss') in local time. */
export function formatExportDateTime(value: Date) {
  return `${value.getFullYear()}-${pad(value.getMonth() + 1)}-${pad(value.getDate())} ${pad(value.getHours())}:${pad(value.getMinutes())}:${pad(value.getSeconds())}`;
}

/** DateFormat('yyyyMMdd'). */
export function exportFileStamp(value: Date) {
  return `${value.getFullYear()}${pad(value.getMonth() + 1)}${pad(value.getDate())}`;
}

export const TEACHER_EXPORT_HEADERS = [
  "ID",
  "Name",
  "Email",
  "Phone",
  "Location",
  "Nationality",
  "Programs",
  "Languages",
  "Status",
  "Submitted At",
];

/** TA-050: the export rows, from the filtered list. */
export function teacherExportRows(apps: TeacherApplicationRow[]): string[][] {
  return apps.map((app) => [
    app.id,
    app.fullName,
    app.email,
    app.phoneNumber,
    app.currentLocation,
    app.nationality,
    app.teachingPrograms.join(", "),
    app.languages.join(", "),
    app.status,
    formatExportDateTime(app.submittedAt),
  ]);
}

// ─── Cutover switch ────────────────────────────────────────────────────────

export const TEACHER_APPLICANTS_CUTOVER_DOC = {
  collection: "settings",
  id: "admin_teacher_applicants_web_cutover",
} as const;

/**
 * settings/admin_teacher_applicants_web_cutover { mode: off | allowlist | all, adminIds }.
 * Fails closed. Mirrors AdminTeacherApplicantsWebCutover.allows in Dart.
 */
export function teacherApplicantsCutoverAllows(data: Data | null | undefined, uid: string): boolean {
  if (!data || !uid) return false;
  const mode = String(data.mode ?? "off").trim().toLowerCase();
  if (mode === "all") return true;
  if (mode !== "allowlist") return false;
  const ids = data.adminIds;
  return Array.isArray(ids) && ids.map(String).includes(uid);
}
