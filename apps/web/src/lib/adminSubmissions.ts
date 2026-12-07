/**
 * Admin → All Submissions: the pure rules behind the screen, ported from
 * lib/features/forms/screens/admin_all_submissions_screen.dart and its review
 * widgets so the Next page groups, filters and counts exactly as the Flutter
 * one did. Feature IDs (F-0xx) refer to docs/migrations/admin-forms/INVENTORY.md.
 */
import { appSearchMatches, searchFieldsOfMap } from "./appSearch.ts";
import { normalizeReviewStatus, reviewStatusLabel, type ReviewStatus } from "./formReview.ts";

type Data = Record<string, unknown>;

// ─── Cutover switch ────────────────────────────────────────────────────────

export const SUBMISSIONS_CUTOVER_DOC = {
  collection: "settings",
  id: "admin_forms_submissions_web_cutover",
} as const;

/**
 * settings/admin_forms_submissions_web_cutover { mode: off | allowlist | all, adminIds }.
 * Fails closed. Mirrors AdminFormsSubmissionsWebCutover.allows in Dart.
 */
export function submissionsCutoverAllows(data: Data | null | undefined, uid: string): boolean {
  if (!data || !uid) return false;
  const mode = String(data.mode ?? "off").trim().toLowerCase();
  if (mode === "all") return true;
  if (mode !== "allowlist") return false;
  const ids = data.adminIds;
  return Array.isArray(ids) && ids.map(String).includes(uid);
}

// ─── Dates ─────────────────────────────────────────────────────────────────

/** Milliseconds of a Firestore Timestamp (or Date); anything else is null, as `as Timestamp?` was. */
export function timestampMillis(value: unknown): number | null {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (value && typeof value === "object") {
    const ts = value as { toMillis?: () => number; seconds?: unknown; nanoseconds?: unknown };
    if (typeof ts.toMillis === "function") return ts.toMillis();
    if (typeof ts.seconds === "number") return ts.seconds * 1000 + Math.floor(Number(ts.nanoseconds ?? 0) / 1e6);
  }
  return null;
}

export function yearMonthOfDate(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}`;
}

export function currentYearMonth(now: Date = new Date()): string {
  return yearMonthOfDate(now);
}

/** "2026-12" moved by `delta` calendar months. */
export function shiftYearMonth(yearMonth: string, delta: number): string {
  const [y, m] = yearMonth.split("-").map(Number);
  if (!y || !m) return yearMonth;
  return yearMonthOfDate(new Date(y, m - 1 + delta, 1));
}

export function isYearMonth(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}$/.test(value);
}

/** Month picker options: the loaded months plus the last 24, newest first (F-014). */
export function monthOptions(available: Iterable<string>, now: Date = new Date()): string[] {
  const set = new Set<string>();
  for (const ym of available) if (ym) set.add(ym);
  for (let i = 0; i < 24; i += 1) set.add(yearMonthOfDate(new Date(now.getFullYear(), now.getMonth() - i, 1)));
  return [...set].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

// ─── Submissions ───────────────────────────────────────────────────────────

export const DAILY_KEY = "__daily_class_report__";
export const WEEKLY_KEY = "__weekly_report__";
export const MONTHLY_KEY = "__monthly_report__";

export type Submission = {
  id: string;
  data: Data;
  userId: string | null;
  formId: string | null;
  formType: string;
  formKey: string | null;
  yearMonth: string | null;
  submittedAtMs: number | null;
  /** `status`, lower-cased, `completed` when missing. */
  status: string;
  reviewStatus: ReviewStatus;
  /** formTitle / form_title / title as stored, unless empty or 'Untitled Form'. */
  storedTitle: string | null;
  templateId: string | null;
  /** Linked shift, '' when none. */
  shiftId: string;
};

const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

export function storedFormTitle(data: Data): string | null {
  const stored = data.formTitle ?? data.form_title ?? data.title;
  if (stored === null || stored === undefined) return null;
  const text = String(stored);
  return text && text !== "Untitled Form" ? text : null;
}

/** shiftId / shift_id / linkedShiftId / linked_shift_id, with 'N/A' treated as none. */
export function resolveShiftId(data: Data): string {
  const raw = data.shiftId ?? data.shift_id ?? data.linkedShiftId ?? data.linked_shift_id;
  const sid = raw === null || raw === undefined ? "" : String(raw).trim();
  if (!sid || sid.toLowerCase() === "n/a") return "";
  return sid;
}

export function formKeyFor(formId: string | null, formType: string): string | null {
  if (formId === null) return null;
  if (formType === "daily") return DAILY_KEY;
  if (formType === "weekly") return WEEKLY_KEY;
  if (formType === "monthly") return MONTHLY_KEY;
  return formId;
}

export function toSubmission(id: string, data: Data): Submission {
  const submittedAtMs = timestampMillis(data.submittedAt);
  const formId = str(data.formId);
  const formType = String(data.formType ?? "").toLowerCase();
  const storedYm = str(data.yearMonth);
  const templateId = str(data.templateId)?.trim() || null;
  return {
    id,
    data,
    userId: str(data.userId),
    formId,
    formType,
    formKey: formKeyFor(formId, formType),
    yearMonth: storedYm ?? (submittedAtMs !== null ? yearMonthOfDate(new Date(submittedAtMs)) : null),
    submittedAtMs,
    status: String(data.status ?? "completed").toLowerCase(),
    reviewStatus: normalizeReviewStatus(data.reviewStatus),
    storedTitle: storedFormTitle(data),
    templateId,
    shiftId: resolveShiftId(data),
  };
}

/** Newest first; undated last (submittedAt ?? 0). */
export function sortNewestFirst(list: Submission[]): Submission[] {
  return [...list].sort((a, b) => (b.submittedAtMs ?? 0) - (a.submittedAtMs ?? 0));
}

/** Form ids whose title has to be looked up, with the document id to try first (templateId, else formId). */
export function titlesToFetch(list: Submission[], known: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const sub of list) {
    if (!sub.formId || sub.formId in known || sub.formId in out) continue;
    if (sub.storedTitle) continue;
    out[sub.formId] = sub.templateId || sub.formId;
  }
  return out;
}

/** Stored titles, first one per form id wins (F-008). */
export function storedTitles(list: Submission[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const sub of list) {
    if (sub.formId && sub.storedTitle && !(sub.formId in out)) out[sub.formId] = sub.storedTitle;
  }
  return out;
}

/** form_templates name/title, else form title/formTitle/name. */
export function resolveFormTitle(templateData: Data | null, legacyFormData: Data | null): string | null {
  const fromTemplate = templateData ? templateData.name ?? templateData.title : null;
  if (fromTemplate !== null && fromTemplate !== undefined && String(fromTemplate)) return String(fromTemplate);
  const fromForm = legacyFormData ? legacyFormData.title ?? legacyFormData.formTitle ?? legacyFormData.name : null;
  if (fromForm !== null && fromForm !== undefined && String(fromForm)) return String(fromForm);
  return null;
}

// ─── Form keys ─────────────────────────────────────────────────────────────

export function formKeyTitle(key: string, titles: Record<string, string>): string {
  if (key === DAILY_KEY) return "Daily Class Report";
  if (key === WEEKLY_KEY) return "Weekly Report";
  if (key === MONTHLY_KEY) return "Monthly Report";
  return titles[key] ?? "Form";
}

export function formKeySortOrder(key: string): number {
  if (key === DAILY_KEY) return 0;
  if (key === WEEKLY_KEY) return 1;
  if (key === MONTHLY_KEY) return 2;
  return 3;
}

export function sortFormKeys(keys: Iterable<string>, titles: Record<string, string>): string[] {
  return [...keys].sort((a, b) => {
    const diff = formKeySortOrder(a) - formKeySortOrder(b);
    if (diff !== 0) return diff;
    const ta = formKeyTitle(a, titles).toLowerCase();
    const tb = formKeyTitle(b, titles).toLowerCase();
    return ta < tb ? -1 : ta > tb ? 1 : 0;
  });
}

/** "All forms", or up to two titles then "+N" (F-016). `allForms` is the translated fallback. */
export function formKeysLabel(selected: Iterable<string>, titles: Record<string, string>, allForms: string): string {
  const keys = sortFormKeys(selected, titles);
  const names = keys.map((key) => formKeyTitle(key, titles)).filter(Boolean);
  if (names.length === 0) return allForms;
  if (names.length <= 2) return names.join(", ");
  return `${names.slice(0, 2).join(", ")} +${names.length - 2}`;
}

// ─── Teachers ──────────────────────────────────────────────────────────────

export type TeacherInfo = {
  uid: string;
  name: string;
  email: string;
  phone: string;
  photoURL: string | null;
  /** Answered through a public link, no account. */
  public?: boolean;
};

const text = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** Name/email/phone as the Flutter screen reads a users doc (F-004). */
export function teacherFromUser(uid: string, data: Data): TeacherInfo {
  const first = text(data.first_name ?? data.firstName);
  const last = text(data.last_name ?? data.lastName);
  const display = text(data.displayName);
  let name = display || `${first} ${last}`.trim();
  const email = text(data.email ?? data["e-mail"]);
  if (!name) name = email ? email.split("@")[0] : "Unknown";
  return {
    uid,
    name,
    email,
    phone: text(data.phone_number ?? data.phoneNumber ?? data.mobile_phone ?? data.mobilePhone ?? data.phone),
    photoURL: typeof data.photoURL === "string" ? data.photoURL : null,
  };
}

/** Public-link senders not otherwise known, named from what they typed (F-009). */
export function publicSubmitters(list: Submission[], known: Record<string, TeacherInfo>): Record<string, TeacherInfo> {
  const out: Record<string, TeacherInfo> = {};
  for (const sub of list) {
    if (sub.data.public_submission !== true || !sub.userId) continue;
    if (sub.userId in known || sub.userId in out) continue;
    const name = text(sub.data.submitter_name).trim();
    out[sub.userId] = {
      uid: sub.userId,
      name: name || "Unknown",
      email: "",
      phone: text(sub.data.submitter_phone),
      photoURL: null,
      public: true,
    };
  }
  return out;
}

/** Favourites first, then name (Dart String.compareTo: code-unit order). */
export function sortTeacherIds(ids: Iterable<string>, favorites: Set<string>, teachers: Record<string, TeacherInfo>): string[] {
  return [...ids].sort((a, b) => {
    const fa = favorites.has(a);
    const fb = favorites.has(b);
    if (fa && !fb) return -1;
    if (!fa && fb) return 1;
    const na = teachers[a]?.name ?? "";
    const nb = teachers[b]?.name ?? "";
    return na < nb ? -1 : na > nb ? 1 : 0;
  });
}

export function teacherMatches(query: string, teacher: TeacherInfo | undefined, uid: string): boolean {
  return appSearchMatches(query, searchFieldsOfMap(teacher ? teacherSearchMap(teacher) : {}, uid));
}

function teacherSearchMap(teacher: TeacherInfo): Data {
  return { uid: teacher.uid, name: teacher.name, email: teacher.email, phone: teacher.phone, photoURL: teacher.photoURL };
}

// ─── Filters ───────────────────────────────────────────────────────────────

export const REVIEW_FILTER_PREFIX = "review:";

export type StatusOption = { value: string | null; label: string };

/** Status picker options; review ones carry the "review:" prefix (F-015). Labels are English source text. */
export const STATUS_OPTIONS: StatusOption[] = [
  { value: null, label: "All Status" },
  { value: "completed", label: "Completed" },
  { value: "pending", label: "Pending" },
  { value: "draft", label: "Draft" },
  { value: `${REVIEW_FILTER_PREFIX}`, label: reviewStatusLabel("") },
  { value: `${REVIEW_FILTER_PREFIX}seen`, label: reviewStatusLabel("seen") },
  { value: `${REVIEW_FILTER_PREFIX}in review`, label: reviewStatusLabel("in review") },
  { value: `${REVIEW_FILTER_PREFIX}accepted`, label: reviewStatusLabel("accepted") },
  { value: `${REVIEW_FILTER_PREFIX}rejected`, label: reviewStatusLabel("rejected") },
];

export function statusOptionLabel(value: string | null): string {
  return STATUS_OPTIONS.find((option) => option.value === value)?.label ?? "All Status";
}

export function matchesStatusFilter(sub: Submission, target: string): boolean {
  const wanted = target.toLowerCase();
  if (wanted.startsWith(REVIEW_FILTER_PREFIX)) return sub.reviewStatus === wanted.slice(REVIEW_FILTER_PREFIX.length);
  return sub.status === wanted;
}

export type SubmissionFilters = {
  teacherIds: Set<string>;
  /** null = all time. */
  month: string | null;
  status: string | null;
  formKeys: Set<string>;
  search: string;
};

export function submissionMatchesSearch(
  query: string,
  sub: Submission,
  teachers: Record<string, TeacherInfo>,
  titles: Record<string, string>,
): boolean {
  if (!query) return true;
  const teacher = sub.userId ? teachers[sub.userId] : undefined;
  const merged: Data = { ...sub.data, ...(teacher ? teacherSearchMap(teacher) : {}) };
  const formTitle = sub.formId ? titles[sub.formId] ?? "" : "";
  return appSearchMatches(query, { ...searchFieldsOfMap(merged, sub.id), additionalValues: [sub.formId ?? "", formTitle] });
}

function passes(
  sub: Submission,
  filters: SubmissionFilters,
  teachers: Record<string, TeacherInfo>,
  titles: Record<string, string>,
  skipForms: boolean,
): boolean {
  if (filters.teacherIds.size > 0 && (!sub.userId || !filters.teacherIds.has(sub.userId))) return false;
  if (filters.month !== null && sub.yearMonth !== filters.month) return false;
  if (filters.status !== null && !matchesStatusFilter(sub, filters.status)) return false;
  if (!skipForms && filters.formKeys.size > 0 && (!sub.formKey || !filters.formKeys.has(sub.formKey))) return false;
  if (filters.search && !submissionMatchesSearch(filters.search, sub, teachers, titles)) return false;
  return true;
}

export function filterSubmissions(
  list: Submission[],
  filters: SubmissionFilters,
  teachers: Record<string, TeacherInfo>,
  titles: Record<string, string>,
): Submission[] {
  return list.filter((sub) => passes(sub, filters, teachers, titles, false));
}

/** Form picker options: keys present under every filter except the form filter. */
export function availableFormKeys(
  list: Submission[],
  filters: SubmissionFilters,
  teachers: Record<string, TeacherInfo>,
  titles: Record<string, string>,
): string[] {
  const keys = new Set<string>();
  for (const sub of list) if (sub.formKey && passes(sub, filters, teachers, titles, true)) keys.add(sub.formKey);
  return sortFormKeys(keys, titles);
}

export function hasActiveFilters(filters: SubmissionFilters): boolean {
  return filters.teacherIds.size > 0 || filters.month !== null || filters.status !== null || filters.formKeys.size > 0;
}

/** "N total · T teachers · C done · P pending" numbers (F-011). */
export function quickStats(list: Submission[]) {
  const teachers = new Set<string>();
  let completed = 0;
  let pending = 0;
  for (const sub of list) {
    if (sub.userId) teachers.add(sub.userId);
    if (sub.status === "completed") completed += 1;
    else if (sub.status === "pending") pending += 1;
  }
  return { total: list.length, teachers: teachers.size, completed, pending };
}

export function groupByTeacher(list: Submission[]): Map<string, Submission[]> {
  const out = new Map<string, Submission[]>();
  for (const sub of list) {
    if (!sub.userId) continue;
    const bucket = out.get(sub.userId);
    if (bucket) bucket.push(sub);
    else out.set(sub.userId, [sub]);
  }
  return out;
}

// ─── Teacher popup (F-024 / F-025) ─────────────────────────────────────────

export function isDailyClassReportForm(formTitle: string | null | undefined, templateId: string | null | undefined): boolean {
  const tid = (templateId ?? "").trim().toLowerCase();
  if (tid === "daily_class_report") return true;
  const title = (formTitle ?? "").toLowerCase();
  return title.includes("daily class report") || title.includes("rapport de classe");
}

/** The title a submission is grouped under in the teacher popup: the stored one, else the looked-up one, else "Form". */
export function popupGroupTitle(sub: Submission, titles: Record<string, string>): string {
  const stored = sub.data.formTitle ?? sub.data.form_title;
  if (stored !== null && stored !== undefined && String(stored)) return String(stored);
  if (sub.formId && titles[sub.formId]) return titles[sub.formId];
  return "Form";
}

export type PopupGroup = { title: string; isDailyReport: boolean; submissions: Submission[] };

/** Groups in first-seen order (the list is newest first), as the Flutter ExpansionTiles were. */
export function popupGroups(list: Submission[], titles: Record<string, string>): PopupGroup[] {
  const groups = new Map<string, Submission[]>();
  for (const sub of list) {
    const title = popupGroupTitle(sub, titles);
    const bucket = groups.get(title);
    if (bucket) bucket.push(sub);
    else groups.set(title, [sub]);
  }
  return [...groups.entries()].map(([title, submissions]) => {
    const first = submissions[0]?.data ?? {};
    const templateId = first.templateId ?? first.template_id;
    return {
      title,
      isDailyReport: isDailyClassReportForm(title, templateId === null || templateId === undefined ? null : String(templateId)),
      submissions,
    };
  });
}

export const GENERAL_UNKNOWN = "General / Unknown";

/** Daily class reports by the linked shift's first student; "General / Unknown" last. */
export function studentGroups(list: Submission[], shiftStudents: Record<string, string[]>): Array<{ student: string; submissions: Submission[] }> {
  const groups = new Map<string, Submission[]>();
  for (const sub of list) {
    const sid = text(sub.data.shiftId ?? sub.data.shift_id);
    const names = sid ? shiftStudents[sid] : undefined;
    const student = names && names.length > 0 ? names[0] : GENERAL_UNKNOWN;
    const bucket = groups.get(student);
    if (bucket) bucket.push(sub);
    else groups.set(student, [sub]);
  }
  return [...groups.keys()]
    .sort((a, b) => {
      if (a === GENERAL_UNKNOWN) return 1;
      if (b === GENERAL_UNKNOWN) return -1;
      return a < b ? -1 : a > b ? 1 : 0;
    })
    .map((student) => ({ student, submissions: groups.get(student) ?? [] }));
}

/** Narrow-screen form cards: 'Daily class report' etc. by formType, else the title; sorted by title. */
export function formCardGroups(list: Submission[], titles: Record<string, string>) {
  const groups = new Map<string, { title: string; submissions: Submission[] }>();
  for (const sub of list) {
    const key = sub.formKey ?? "other";
    const title =
      sub.formType === "daily"
        ? "Daily class report"
        : sub.formType === "weekly"
          ? "Weekly report"
          : sub.formType === "monthly"
            ? "Monthly report"
            : titles[key] ?? "Form";
    const group = groups.get(key) ?? { title, submissions: [] };
    group.submissions.push(sub);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((group) => ({ ...group, submissions: sortNewestFirst(group.submissions), completed: group.submissions.filter((sub) => text(sub.data.status).toLowerCase() === "completed").length }))
    .sort((a, b) => (a.title < b.title ? -1 : a.title > b.title ? 1 : 0));
}

// ─── Submission details (F-026 – F-028) ────────────────────────────────────

/** Label for an answer whose question is not on the template: "Question N" or Title Case. */
export function fallbackFieldLabel(fieldId: string): { kind: "number"; number: string } | { kind: "text"; text: string } {
  if (/^\d+$/.test(fieldId)) return { kind: "number", number: fieldId };
  return {
    kind: "text",
    text: fieldId
      .replace(/_/g, " ")
      .split(" ")
      .map((word) => (word ? word[0].toUpperCase() + word.slice(1) : ""))
      .join(" "),
  };
}

export type FileAnswer = { name: string; url: string };

export type AnswerView =
  | { kind: "empty" }
  | { kind: "text"; text: string }
  | { kind: "bool"; value: boolean }
  | { kind: "number"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "file"; files: FileAnswer[] }
  | { kind: "other"; text: string };

function fileOf(value: unknown): FileAnswer | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const data = value as Data;
  const url = text(data.downloadURL ?? data.url).trim();
  if (!/^https?:\/\//i.test(url)) return null;
  const name = text(data.fileName ?? data.name).trim() || url.split("?")[0].split("/").pop() || url;
  return { name, url };
}

function plain(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  const ms = timestampMillis(value);
  if (ms !== null) return new Date(ms).toISOString();
  if (Array.isArray(value)) return value.map(plain).join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Data)
      .map(([key, item]) => `${key}: ${plain(item)}`)
      .join(", ");
  }
  return String(value);
}

/** How one answer is shown in the details view. */
export function answerView(value: unknown): AnswerView {
  if (value === null || value === undefined) return { kind: "empty" };
  if (typeof value === "string") return value === "" ? { kind: "empty" } : { kind: "text", text: value };
  if (typeof value === "boolean") return { kind: "bool", value };
  if (typeof value === "number") return { kind: "number", text: String(value) };
  const file = fileOf(value);
  if (file) return { kind: "file", files: [file] };
  if (Array.isArray(value)) {
    const files = value.map(fileOf);
    if (value.length > 0 && files.every(Boolean)) return { kind: "file", files: files as FileAnswer[] };
    return { kind: "list", items: value.map(plain) };
  }
  return { kind: "other", text: plain(value) };
}

/** "1 hour 30 min", "2 hours", "45 min" (F-026). */
export function durationLabel(startMs: number, endMs: number): string {
  const minutesTotal = Math.floor((endMs - startMs) / 60000);
  const hours = Math.trunc(minutesTotal / 60);
  const minutes = minutesTotal % 60;
  if (hours > 0) return `${hours} ${hours === 1 ? "hour" : "hours"}${minutes > 0 ? ` ${minutes} min` : ""}`;
  return `${minutes} min`;
}

// ─── Review (F-029 – F-033) ────────────────────────────────────────────────

export const REVIEW_OPTIONS: ReviewStatus[] = ["", "seen", "in review", "accepted", "rejected"];

export function reviewChipColor(status: ReviewStatus): string {
  if (status === "in review") return "#F59E0B";
  if (status === "accepted") return "#059669";
  if (status === "rejected") return "#DC2626";
  return "#6B7280";
}

/** The update FormReviewService.setStatus writes; `remove` is deleteField(). */
export function reviewStatusUpdate(status: ReviewStatus, uid: string, now: unknown, remove: unknown): Data {
  const cleared = status === "";
  return {
    reviewStatus: cleared ? remove : status,
    reviewedAt: cleared ? remove : now,
    reviewedBy: cleared ? remove : uid,
    reviewNotifiedAt: remove,
    reviewNotifiedBy: remove,
    reviewNotifiedStatus: remove,
  };
}

/** The update FormReviewService.saveNote writes. */
export function adminNoteUpdate(note: string, uid: string, now: unknown, remove: unknown): Data {
  const trimmed = note.trim();
  return {
    adminNote: trimmed ? trimmed : remove,
    adminNoteAt: trimmed ? now : remove,
    adminNoteBy: trimmed ? uid : remove,
  };
}

/** userId / submittedBy / teacherId / teacher_id. */
export function submitterOf(data: Data): string | null {
  for (const key of ["userId", "submittedBy", "teacherId", "teacher_id"]) {
    const value = data[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

export function decisionFormTitle(data: Data): string {
  const value = data.formTitle ?? data.formName ?? data.form_title;
  return value === null || value === undefined ? "" : String(value);
}

/** sendAdminNotification payload for an accepted/rejected decision; null when nobody can be told. */
export function decisionNotificationPayload(input: {
  responseId: string;
  data: Data;
  status: ReviewStatus;
  adminId: string | null;
  title: string;
  body: string;
}): Data | null {
  const teacherId = submitterOf(input.data);
  if (!teacherId || !input.adminId || input.data.public_submission === true) return null;
  return {
    recipientType: "selected",
    recipientIds: [teacherId],
    notificationTitle: input.title,
    notificationBody: input.body,
    notificationData: {
      type: "form_decision",
      formResponseId: input.responseId,
      formId: text(input.data.formId ?? input.data.templateId),
      reviewStatus: input.status,
      yearMonth: text(input.data.yearMonth),
    },
    sendEmail: false,
    adminId: input.adminId,
  };
}

export type DeliveryResult = "pushed" | "visibleOnly" | "failed" | "noTeacher";

export function deliveryFromResult(result: unknown): DeliveryResult {
  const results = result && typeof result === "object" ? (result as Data).results : null;
  const success = results && typeof results === "object" ? Number((results as Data).fcmSuccess ?? 0) : 0;
  return success > 0 ? "pushed" : "visibleOnly";
}

/** Written after the notification attempt; `reviewNotifiedAt/By` only when a push went out. */
export function notificationAttemptUpdate(status: ReviewStatus, pushed: boolean, uid: string, now: unknown): Data {
  return {
    reviewNotificationAttemptedAt: now,
    reviewNotifiedStatus: status,
    ...(pushed ? { reviewNotifiedAt: now, reviewNotifiedBy: uid } : {}),
  };
}

// ─── Preferences (F-003 / F-020) ───────────────────────────────────────────

export type AdminPreferences = { favoriteTeacherIds: string[]; defaultViewMode: string; defaultShowAllMonths: boolean };

export function parsePreferences(data: Data | null | undefined): AdminPreferences {
  return {
    favoriteTeacherIds: Array.isArray(data?.favoriteTeacherIds) ? data.favoriteTeacherIds.map(String) : [],
    defaultViewMode: typeof data?.defaultViewMode === "string" ? data.defaultViewMode : "by_teacher",
    defaultShowAllMonths: data?.defaultShowAllMonths === true,
  };
}

/** The opening view: the audit link's month, else the saved preference, else this month. */
export function initialMonth(params: { month: string | null; showAllByDefault: boolean; now?: Date }): string | null {
  if (params.month && isYearMonth(params.month)) return params.month;
  if (params.showAllByDefault) return null;
  return currentYearMonth(params.now);
}
