/**
 * Rules for the admin Tasks page, ported from the Flutter screen
 * (lib/features/tasks/: models/task.dart, models/task_trade_offer.dart,
 * screens/quick_tasks_screen.dart, widgets/*) and the recurrence model it
 * uses (lib/features/shift_management/models/enhanced_recurrence.dart).
 * Pure so they can be tested without Firestore; the page and
 * adminTasksData.ts only wire them up.
 *
 * Inventory and parity notes: docs/migrations/admin-tasks/.
 */

import { appSearchMatches, searchFieldsOfMap } from "./appSearch.ts";

type Data = Record<string, unknown>;

// ─── Timestamps ────────────────────────────────────────────────────────────

/** A Firestore Timestamp's value. Kept as read so an unchanged date is written back exactly. */
export type Ts = { seconds: number; nanoseconds: number };

export const isTs = (value: unknown): value is Ts =>
  !!value &&
  typeof value === "object" &&
  typeof (value as Ts).seconds === "number" &&
  typeof (value as Ts).nanoseconds === "number";

const readTs = (value: unknown): Ts | null => (isTs(value) ? { seconds: value.seconds, nanoseconds: value.nanoseconds } : null);

export const tsToDate = (ts: Ts): Date => new Date(ts.seconds * 1000 + Math.floor(ts.nanoseconds / 1e6));

export const tsFromDate = (date: Date): Ts => {
  const ms = date.getTime();
  const seconds = Math.floor(ms / 1000);
  return { seconds, nanoseconds: (ms - seconds * 1000) * 1e6 };
};

export const tsMillis = (ts: Ts): number => ts.seconds * 1000 + ts.nanoseconds / 1e6;

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

/**
 * Dart `DateTime.toIso8601String()` of a local date, as the Flutter app sends
 * dates to the task e-mail callables: `2026-12-06T18:44:00.123` (no zone).
 */
export function dartIsoString(date: Date): string {
  return (
    `${pad(date.getFullYear(), 4)}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}.${pad(date.getMilliseconds(), 3)}`
  );
}

// ─── Date text (intl DateFormat patterns, en_US) ───────────────────────────

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Formats with the DateFormat tokens the Flutter screen uses: yyyy y MMM dd d EEEE hh h mm a. */
export function formatDate(date: Date, pattern: string): string {
  return pattern.replace(/yyyy|y|MMM|dd|d|EEEE|hh|h|mm|a/g, (token) => {
    const h12 = date.getHours() % 12 === 0 ? 12 : date.getHours() % 12;
    switch (token) {
      case "yyyy":
      case "y":
        return String(date.getFullYear());
      case "MMM":
        return MONTHS[date.getMonth()];
      case "dd":
        return pad(date.getDate());
      case "d":
        return String(date.getDate());
      case "EEEE":
        return WEEKDAYS[date.getDay()];
      case "hh":
        return pad(h12);
      case "h":
        return String(h12);
      case "mm":
        return pad(date.getMinutes());
      case "a":
        return date.getHours() < 12 ? "AM" : "PM";
      default:
        return token;
    }
  });
}

/** DateFormat.yMMMd().add_jm(): `Dec 6, 2026 6:44 PM`. */
export const formatYMMMdJm = (date: Date) => formatDate(date, "MMM d, y h:mm a");

export const startOfDay = (date: Date) => new Date(date.getFullYear(), date.getMonth(), date.getDate());

// ─── Enums ─────────────────────────────────────────────────────────────────

export type TaskStatus = "todo" | "inProgress" | "done";
export type TaskPriority = "low" | "medium" | "high";
export type LegacyRecurrence = "none" | "daily" | "weekly" | "monthly";
export type RecurrenceKind = "none" | "daily" | "weekly" | "monthly" | "yearly";

export const STATUSES: TaskStatus[] = ["todo", "inProgress", "done"];
export const PRIORITIES: TaskPriority[] = ["low", "medium", "high"];

export const STATUS_LABEL: Record<TaskStatus, string> = { todo: "To Do", inProgress: "In Progress", done: "Completed" };
export const PRIORITY_LABEL: Record<TaskPriority, string> = { low: "Low", medium: "Medium", high: "High" };
export const STATUS_COLOR: Record<TaskStatus, string> = { todo: "#3B82F6", inProgress: "#8B5CF6", done: "#10B981" };
export const PRIORITY_COLOR: Record<TaskPriority, string> = { low: "#10B981", medium: "#F59E0B", high: "#EF4444" };

export const statusValue = (s: TaskStatus) => `TaskStatus.${s}`;
export const priorityValue = (p: TaskPriority) => `TaskPriority.${p}`;
export const legacyRecurrenceValue = (r: LegacyRecurrence) => `RecurrenceType.${r}`;

/**
 * Stored status → status. The Flutter model reads only `TaskStatus.x`; the
 * old bulk "Change Status" wrote the bare name (`done`), which Flutter then
 * showed as To Do. Here a bare name means what it says.
 */
export function parseStatus(value: unknown): TaskStatus {
  const raw = typeof value === "string" ? value : "";
  const name = raw.startsWith("TaskStatus.") ? raw.slice("TaskStatus.".length) : raw;
  return (STATUSES as string[]).includes(name) ? (name as TaskStatus) : "todo";
}

export function parsePriority(value: unknown): TaskPriority {
  const raw = typeof value === "string" ? value : "";
  const name = raw.startsWith("TaskPriority.") ? raw.slice("TaskPriority.".length) : raw;
  return (PRIORITIES as string[]).includes(name) ? (name as TaskPriority) : "medium";
}

function parseLegacyRecurrence(value: unknown): LegacyRecurrence {
  const all: LegacyRecurrence[] = ["none", "daily", "weekly", "monthly"];
  for (const r of all) if (value === legacyRecurrenceValue(r)) return r;
  return "none";
}

// ─── Recurrence (EnhancedRecurrence) ───────────────────────────────────────

export type Recurrence = {
  type: RecurrenceKind;
  endDate: Date | null;
  excludedDates: Date[];
  /** 1 = Monday … 7 = Sunday. */
  excludedWeekdays: number[];
  selectedWeekdays: number[];
  /** Kept as stored; the tasks UI never edits per-day times. */
  weekdayTimeSlots: unknown[];
  useDifferentTimesPerDay: boolean;
  selectedMonthDays: number[];
  selectedMonths: number[];
};

export const NO_RECURRENCE: Recurrence = {
  type: "none",
  endDate: null,
  excludedDates: [],
  excludedWeekdays: [],
  selectedWeekdays: [],
  weekdayTimeSlots: [],
  useDifferentTimesPerDay: false,
  selectedMonthDays: [],
  selectedMonths: [],
};

const KINDS: RecurrenceKind[] = ["none", "daily", "weekly", "monthly", "yearly"];
export const KIND_LABEL: Record<RecurrenceKind, string> = {
  none: "No Recurrence",
  daily: "Daily",
  weekly: "Weekly",
  monthly: "Monthly",
  yearly: "Yearly",
};
export const WEEKDAY_SHORT = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

const intList = (value: unknown): number[] =>
  Array.isArray(value) ? value.filter((v): v is number => typeof v === "number" && Number.isInteger(v)) : [];
const dayList = (value: unknown): number[] => intList(value).filter((d) => d >= 1 && d <= 7);

export function parseRecurrence(value: unknown): Recurrence {
  const data = (value && typeof value === "object" ? value : {}) as Data;
  const type = KINDS.find((k) => k === data.type) ?? "none";
  const end = readTs(data.endDate);
  return {
    type,
    endDate: end ? tsToDate(end) : null,
    excludedDates: Array.isArray(data.excludedDates)
      ? data.excludedDates.map(readTs).filter((t): t is Ts => !!t).map(tsToDate)
      : [],
    excludedWeekdays: dayList(data.excludedWeekdays),
    selectedWeekdays: dayList(data.selectedWeekdays),
    weekdayTimeSlots: Array.isArray(data.weekdayTimeSlots) ? data.weekdayTimeSlots : [],
    useDifferentTimesPerDay: data.useDifferentTimesPerDay === true,
    selectedMonthDays: intList(data.selectedMonthDays),
    selectedMonths: intList(data.selectedMonths),
  };
}

/** Task.fromFirestore without `enhancedRecurrence`: the old single-value field. */
function recurrenceFromLegacy(legacy: LegacyRecurrence): Recurrence {
  if (legacy === "daily") return { ...NO_RECURRENCE, type: "daily" };
  if (legacy === "weekly") return { ...NO_RECURRENCE, type: "weekly", selectedWeekdays: [1, 2, 3, 4, 5] };
  if (legacy === "monthly") return { ...NO_RECURRENCE, type: "monthly", selectedMonthDays: [1] };
  return { ...NO_RECURRENCE };
}

export function serializeRecurrence(r: Recurrence, toTs: (d: Date) => unknown): Data {
  return {
    type: r.type,
    endDate: r.endDate ? toTs(r.endDate) : null,
    excludedDates: r.excludedDates.map(toTs),
    excludedWeekdays: r.excludedWeekdays,
    selectedWeekdays: r.selectedWeekdays,
    weekdayTimeSlots: r.weekdayTimeSlots,
    useDifferentTimesPerDay: r.useDifferentTimesPerDay,
    selectedMonthDays: r.selectedMonthDays,
    selectedMonths: r.selectedMonths,
  };
}

export function recurrenceIsValid(r: Recurrence): boolean {
  if (r.type === "weekly") return r.selectedWeekdays.length > 0;
  if (r.type === "monthly") return r.selectedMonthDays.length > 0;
  if (r.type === "yearly") return r.selectedMonths.length > 0;
  return true;
}

const ordinal = (n: number) => {
  if (n >= 11 && n <= 13) return `${n}th`;
  const s = n % 10 === 1 ? "st" : n % 10 === 2 ? "nd" : n % 10 === 3 ? "rd" : "th";
  return `${n}${s}`;
};

/** EnhancedRecurrence.description (the English text, same as the localized one in English). */
export function recurrenceDescription(r: Recurrence): string {
  switch (r.type) {
    case "none":
      return "No recurrence";
    case "daily": {
      let desc = "Daily";
      if (r.excludedWeekdays.length > 0) desc += ` (excluding ${r.excludedWeekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(", ")})`;
      if (r.excludedDates.length > 0) desc += ` (${r.excludedDates.length} specific dates excluded)`;
      return desc;
    }
    case "weekly":
      return `Weekly on ${r.selectedWeekdays.map((d) => WEEKDAY_SHORT[d - 1]).join(", ")}`;
    case "monthly":
      return r.selectedMonthDays.length <= 3
        ? `Monthly on ${r.selectedMonthDays.map(ordinal).join(", ")}`
        : `Monthly on ${r.selectedMonthDays.length} selected days`;
    case "yearly":
      return `Yearly in ${r.selectedMonths.map((m) => MONTHS[m - 1] ?? "").join(", ")}`;
  }
}

/** ISO weekday of a local date: 1 = Monday … 7 = Sunday. */
const isoWeekday = (d: Date) => ((d.getDay() + 6) % 7) + 1;

const sameDay = (a: Date, b: Date) =>
  a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

function dateExcluded(r: Recurrence, d: Date): boolean {
  if (r.excludedDates.some((x) => sameDay(x, d))) return true;
  return r.excludedWeekdays.includes(isoWeekday(d));
}

/**
 * EnhancedRecurrence.generateOccurrences: walks forward one day (24 h) at a
 * time from `start`, keeping matching days, until `maxCount`, the end date or
 * ten years. No recurrence or an invalid one gives `[start]`.
 */
export function generateOccurrences(r: Recurrence, start: Date, maxCount: number): Date[] {
  if (r.type === "none" || !recurrenceIsValid(r)) return [start];
  const out: Date[] = [];
  let current = new Date(start.getTime());
  while (out.length < maxCount && (r.endDate === null || current.getTime() < r.endDate.getTime())) {
    let match = false;
    if (r.type === "daily") match = true;
    else if (r.type === "weekly") match = r.selectedWeekdays.includes(isoWeekday(current));
    else if (r.type === "monthly") match = r.selectedMonthDays.includes(current.getDate());
    else if (r.type === "yearly") match = r.selectedMonths.includes(current.getMonth() + 1);
    if (match && !dateExcluded(r, current)) out.push(current);
    current = new Date(current.getTime() + 86_400_000);
    if (current.getFullYear() > start.getFullYear() + 10) break;
  }
  return out;
}

/** Details view: occurrences from max(now, due), five generated, then only future ones up to the end date. */
export function upcomingOccurrences(r: Recurrence, due: Date, now: Date): Date[] {
  const from = due.getTime() > now.getTime() ? due : now;
  return generateOccurrences(r, from, 5).filter(
    (d) => d.getTime() >= now.getTime() && (r.endDate === null || d.getTime() <= r.endDate.getTime()),
  );
}

/** "Today 6:44 PM" / "Tomorrow …" / "Monday, Dec 7 • …" within a week / "Dec 7, 2026 • …". */
export function occurrenceText(date: Date, now: Date): string {
  const today = startOfDay(now);
  const day = startOfDay(date);
  const diff = Math.round((day.getTime() - today.getTime()) / 86_400_000);
  if (diff === 0) return `Today ${formatDate(date, "h:mm a")}`;
  if (diff === 1) return `Tomorrow ${formatDate(date, "h:mm a")}`;
  if (diff < 7) return formatDate(date, "EEEE, MMM d • h:mm a");
  return formatDate(date, "MMM d, yyyy • h:mm a");
}

/** Picker type switch: clears the other types' lists, keeps excluded dates and the end date. */
export function switchRecurrenceKind(r: Recurrence, kind: RecurrenceKind): Recurrence {
  return {
    ...r,
    type: kind,
    excludedWeekdays: kind === "daily" ? r.excludedWeekdays : [],
    selectedWeekdays: kind === "weekly" ? r.selectedWeekdays : [],
    selectedMonthDays: kind === "monthly" ? r.selectedMonthDays : [],
    selectedMonths: kind === "yearly" ? r.selectedMonths : [],
  };
}

/** Picker: toggling a weekday chip keeps click order (as Flutter does). */
export const toggleInOrder = (list: number[], value: number): number[] =>
  list.includes(value) ? list.filter((v) => v !== value) : [...list, value];

/** Picker: toggling a month day / month keeps the list sorted. */
export const toggleSorted = (list: number[], value: number): number[] =>
  (list.includes(value) ? list.filter((v) => v !== value) : [...list, value]).sort((a, b) => a - b);

export function addExcludedDate(r: Recurrence, date: Date): Recurrence {
  if (r.excludedDates.some((d) => sameDay(d, date))) return r;
  return { ...r, excludedDates: [...r.excludedDates, date].sort((a, b) => a.getTime() - b.getTime()) };
}

/** Recurrence kind → the old `recurrenceType` the edit dialog mirrors (yearly is stored as monthly). */
export const legacyFromKind = (kind: RecurrenceKind): LegacyRecurrence =>
  kind === "yearly" ? "monthly" : kind === "none" ? "none" : kind;

/**
 * Edit dialog opening fix-up: a stored type of `none` with day lists means
 * monthly / weekly / yearly; an old `recurrenceType` with nothing else maps
 * to the start date's weekday or day.
 */
export function recurrenceForEdit(task: Pick<Task, "recurrence" | "recurrenceType" | "startDate">, now: Date): Recurrence {
  const r = task.recurrence;
  if (r.type !== "none") return r;
  if (r.selectedMonthDays.length > 0) return { ...r, type: "monthly" };
  if (r.selectedWeekdays.length > 0) return { ...r, type: "weekly" };
  if (r.selectedMonths.length > 0) return { ...r, type: "yearly" };
  const start = task.startDate ? tsToDate(task.startDate) : now;
  if (task.recurrenceType === "daily") return { ...r, type: "daily" };
  if (task.recurrenceType === "weekly") return { ...r, type: "weekly", selectedWeekdays: [isoWeekday(start)] };
  if (task.recurrenceType === "monthly") return { ...r, type: "monthly", selectedMonthDays: [start.getDate()] };
  return r;
}

// ─── Task ──────────────────────────────────────────────────────────────────

export type TaskAttachment = {
  id: string;
  fileName: string;
  originalName: string;
  downloadUrl: string;
  fileType: string;
  fileSize: number;
  /** Missing on read → the time it was read (Flutter's `DateTime.now()`). */
  uploadedAt: Ts;
  uploadedBy: string;
};

export type Task = {
  id: string;
  title: string;
  description: string;
  createdBy: string;
  assignedTo: string[];
  /** Required by the Flutter model; a document without one no longer breaks the whole list. */
  dueDate: Ts | null;
  priority: TaskPriority;
  status: TaskStatus;
  /** The stored status text, for the trade rules that compare it exactly. */
  statusRaw: unknown;
  isRecurring: boolean;
  recurrenceType: LegacyRecurrence;
  recurrence: Recurrence;
  /** Missing → written as now on the next save (as Flutter does). */
  createdAt: Ts | null;
  attachments: TaskAttachment[];
  completedAt: Ts | null;
  overdueDaysAtCompletion: number | null;
  isArchived: boolean;
  archivedAt: Ts | null;
  startDate: Ts | null;
  isDraft: boolean;
  publishedAt: Ts | null;
  location: string | null;
  startTime: string | null;
  endTime: string | null;
  labels: string[];
  subTaskIds: string[];
  firstOpenedAt: Ts | null;
  firstViewedAt: Ts | null;
  assigneeFirstOpenedAt: Record<string, Ts>;
  offer: TaskOffer | null;
  /** Raw assignedTo as the trade rules read it (list, or a legacy single string). */
  tradeAssignees: string[];
  isArchivedRaw: boolean;
  isDraftRaw: boolean;
};

export type TaskOffer = { offeredBy: string; offeredByName: string; offeredAt: Ts | null };

const str = (value: unknown, fallback = ""): string => (typeof value === "string" ? value : fallback);
const strOrNull = (value: unknown): string | null => (typeof value === "string" ? value : null);
const strList = (value: unknown): string[] => (Array.isArray(value) ? value.map((v) => String(v)) : []);

export function parseAttachment(value: unknown, now: Date): TaskAttachment {
  const d = (value && typeof value === "object" ? value : {}) as Data;
  return {
    id: str(d.id),
    fileName: str(d.fileName),
    originalName: str(d.originalName),
    downloadUrl: str(d.downloadUrl),
    fileType: str(d.fileType),
    fileSize: typeof d.fileSize === "number" ? d.fileSize : 0,
    uploadedAt: readTs(d.uploadedAt) ?? tsFromDate(now),
    uploadedBy: str(d.uploadedBy),
  };
}

/** TaskTradeOffer.fromTaskData: offered only when the flag is true and someone is named. */
export function parseOffer(data: Data): TaskOffer | null {
  if (data.offeredForTrade !== true) return null;
  const by = String(data.offeredBy ?? "").trim();
  if (!by) return null;
  return { offeredBy: by, offeredByName: String(data.offeredByName ?? "").trim(), offeredAt: readTs(data.offeredAt) };
}

/** Task.fromFirestore, plus the trade fields. */
export function parseTask(id: string, data: Data, now: Date = new Date()): Task {
  const assigned = data.assignedTo;
  const assignedTo = Array.isArray(assigned) ? assigned.map((v) => String(v)) : typeof assigned === "string" ? [assigned] : [];
  const recurrenceType = parseLegacyRecurrence(data.recurrenceType);
  const opened: Record<string, Ts> = {};
  if (data.assigneeFirstOpenedAt && typeof data.assigneeFirstOpenedAt === "object") {
    for (const [k, v] of Object.entries(data.assigneeFirstOpenedAt as Data)) {
      const t = readTs(v);
      if (t) opened[k] = t;
    }
  }
  return {
    id,
    title: str(data.title),
    description: str(data.description),
    createdBy: str(data.createdBy),
    assignedTo,
    dueDate: readTs(data.dueDate),
    priority: parsePriority(data.priority),
    status: parseStatus(data.status),
    statusRaw: data.status,
    isRecurring: data.isRecurring === true,
    recurrenceType,
    recurrence: data.enhancedRecurrence != null ? parseRecurrence(data.enhancedRecurrence) : recurrenceFromLegacy(recurrenceType),
    createdAt: readTs(data.createdAt),
    attachments: Array.isArray(data.attachments) ? data.attachments.map((a) => parseAttachment(a, now)) : [],
    completedAt: readTs(data.completedAt),
    overdueDaysAtCompletion: typeof data.overdueDaysAtCompletion === "number" ? data.overdueDaysAtCompletion : null,
    isArchived: data.isArchived === true,
    archivedAt: readTs(data.archivedAt),
    startDate: readTs(data.startDate),
    isDraft: data.isDraft === true,
    publishedAt: readTs(data.publishedAt),
    location: strOrNull(data.location),
    startTime: strOrNull(data.startTime),
    endTime: strOrNull(data.endTime),
    labels: strList(data.labels),
    subTaskIds: strList(data.subTaskIds),
    firstOpenedAt: readTs(data.firstOpenedAt),
    firstViewedAt: readTs(data.firstViewedAt),
    assigneeFirstOpenedAt: opened,
    offer: parseOffer(data),
    tradeAssignees: assignedTo,
    isArchivedRaw: data.isArchived === true,
    isDraftRaw: data.isDraft === true,
  };
}

export type Converters = {
  /** Firestore Timestamp from a kept value. */
  ts: (t: Ts) => unknown;
  /** Firestore Timestamp from a Date. */
  date: (d: Date) => unknown;
};

/**
 * Task.toFirestore: every field the model owns; optional ones only when set,
 * so an update never clears them. The view-tracking fields (firstOpenedAt,
 * firstViewedAt, assigneeFirstOpenedAt) are left out: only the "opened" write
 * sets them, and writing back the copy read when the page loaded could undo
 * an open recorded since.
 */
export function serializeTask(task: Task, now: Date, c: Converters): Data {
  const out: Data = {
    title: task.title,
    description: task.description,
    createdBy: task.createdBy,
    assignedTo: task.assignedTo,
    priority: priorityValue(task.priority),
    status: statusValue(task.status),
    isRecurring: task.isRecurring,
    recurrenceType: legacyRecurrenceValue(task.recurrenceType),
    enhancedRecurrence: serializeRecurrence(task.recurrence, c.date),
    createdAt: task.createdAt ? c.ts(task.createdAt) : c.date(now),
    attachments: task.attachments.map((a) => serializeAttachment(a, c)),
    isArchived: task.isArchived,
    isDraft: task.isDraft,
    labels: task.labels,
    subTaskIds: task.subTaskIds,
  };
  if (task.dueDate) out.dueDate = c.ts(task.dueDate);
  if (task.completedAt) out.completedAt = c.ts(task.completedAt);
  if (task.overdueDaysAtCompletion !== null) out.overdueDaysAtCompletion = task.overdueDaysAtCompletion;
  if (task.archivedAt) out.archivedAt = c.ts(task.archivedAt);
  if (task.startDate) out.startDate = c.ts(task.startDate);
  if (task.publishedAt) out.publishedAt = c.ts(task.publishedAt);
  if (task.location !== null) out.location = task.location;
  if (task.startTime !== null) out.startTime = task.startTime;
  if (task.endTime !== null) out.endTime = task.endTime;
  return out;
}

export const serializeAttachment = (a: TaskAttachment, c: Converters): Data => ({
  id: a.id,
  fileName: a.fileName,
  originalName: a.originalName,
  downloadUrl: a.downloadUrl,
  fileType: a.fileType,
  fileSize: a.fileSize,
  uploadedAt: c.ts(a.uploadedAt),
  uploadedBy: a.uploadedBy,
});

/** A new task with the model's defaults. */
export function blankTask(id: string, createdBy: string): Task {
  return {
    id,
    title: "",
    description: "",
    createdBy,
    assignedTo: [],
    dueDate: null,
    priority: "medium",
    status: "todo",
    statusRaw: statusValue("todo"),
    isRecurring: false,
    recurrenceType: "none",
    recurrence: { ...NO_RECURRENCE },
    createdAt: null,
    attachments: [],
    completedAt: null,
    overdueDaysAtCompletion: null,
    isArchived: false,
    archivedAt: null,
    startDate: null,
    isDraft: false,
    publishedAt: null,
    location: null,
    startTime: null,
    endTime: null,
    labels: [],
    subTaskIds: [],
    firstOpenedAt: null,
    firstViewedAt: null,
    assigneeFirstOpenedAt: {},
    offer: null,
    tradeAssignees: [],
    isArchivedRaw: false,
    isDraftRaw: false,
  };
}

// ─── Notifications (TaskService) ───────────────────────────────────────────

/** The status name the callables expect: `todo` / `inProgress` / `done`. */
export const statusName = (s: TaskStatus) => s;

/**
 * TaskService._sendTaskEditNotificationToAdmins: the critical changes
 * between the stored task and the new one, or null when there are none.
 */
export function criticalChanges(oldTask: Task, next: Task): Record<string, { old: unknown; new: unknown }> | null {
  const changes: Record<string, { old: unknown; new: unknown }> = {};
  if (oldTask.title !== next.title) changes.title = { old: oldTask.title, new: next.title };
  if (oldTask.description !== next.description) changes.description = { old: oldTask.description, new: next.description };
  const oldDue = oldTask.dueDate ? tsMillis(oldTask.dueDate) : null;
  const newDue = next.dueDate ? tsMillis(next.dueDate) : null;
  if (oldDue !== newDue) {
    changes.dueDate = {
      old: oldTask.dueDate ? dartIsoString(tsToDate(oldTask.dueDate)) : null,
      new: next.dueDate ? dartIsoString(tsToDate(next.dueDate)) : null,
    };
  }
  const oldSet = new Set(oldTask.assignedTo);
  const newSet = new Set(next.assignedTo);
  if (oldSet.size !== newSet.size || [...newSet].some((id) => !oldSet.has(id))) {
    changes.assignedTo = { old: oldTask.assignedTo, new: next.assignedTo };
  }
  return Object.keys(changes).length > 0 ? changes : null;
}

/** Assignees on the new task that were not on the old one (they get the "assigned" e-mail). */
export function addedAssignees(oldTask: Task, next: Task): string[] {
  const old = new Set(oldTask.assignedTo);
  return [...new Set(next.assignedTo)].filter((id) => !old.has(id));
}

/** "first last" from a users document, trimmed. */
export function fullNameOf(data: Data | null | undefined): string {
  if (!data) return "";
  return `${String(data.first_name ?? "").trim()} ${String(data.last_name ?? "").trim()}`.trim();
}

/** Sender name for the e-mails: full name, else the signed-in e-mail, else the fallback. */
export function senderName(data: Data | null | undefined, authEmail: string | null, fallback: string): string {
  const raw = data ? `${String(data.first_name ?? "")} ${String(data.last_name ?? "")}`.trim() : "";
  if (raw) return raw;
  return authEmail ?? fallback;
}

// ─── Status changes ────────────────────────────────────────────────────────

/**
 * Details view "Update Status": the first move to done stamps completedAt
 * and the whole days past due; leaving done keeps both.
 */
export function withStatus(task: Task, status: TaskStatus, now: Date): Task {
  const next: Task = { ...task, status };
  if (task.status !== "done" && status === "done") {
    const due = task.dueDate ? tsToDate(task.dueDate) : null;
    next.completedAt = tsFromDate(now);
    next.overdueDaysAtCompletion = due && now.getTime() > due.getTime() ? Math.floor((now.getTime() - due.getTime()) / 86_400_000) : 0;
  }
  return next;
}

/** Details view: tasks the Flutter app will not let anyone submit (a failed application lookup). */
export function isNoMatchApplicationTask(task: Pick<Task, "title" | "description">): boolean {
  const title = task.title.toLowerCase();
  const desc = task.description.toLowerCase();
  return (title.includes("application form") || title.includes("update application")) && desc.includes("unable to");
}

// ─── Tabs, filters, search ─────────────────────────────────────────────────

export type TabKey = "all" | "my_tasks" | "today" | "drafts" | "offered";

export type DueRange = { start: Date; end: Date };
export type RecurringFilter = "recurring" | "oneTime" | null;

export type TaskFilters = {
  status: TaskStatus | null;
  priority: TaskPriority | null;
  assignedTo: string[];
  assignedBy: string | null;
  due: DueRange | null;
  recurring: RecurringFilter;
  labels: string[];
};

export const NO_FILTERS: TaskFilters = {
  status: null,
  priority: null,
  assignedTo: [],
  assignedBy: null,
  due: null,
  recurring: null,
  labels: [],
};

export function activeFilterCount(f: TaskFilters): number {
  return [
    f.status !== null,
    f.priority !== null,
    f.assignedTo.length > 0,
    f.assignedBy !== null,
    f.due !== null,
    f.recurring !== null,
    f.labels.length > 0,
  ].filter(Boolean).length;
}

const dueMs = (t: Task) => (t.dueDate ? tsMillis(t.dueDate) : null);

/**
 * _filterTasks: status, priority, due range, assigned by, assigned to,
 * search (title or description), recurring, labels. The due range covers the
 * whole last day (Flutter stopped at its first instant).
 */
export function filterTasks(tasks: Task[], f: TaskFilters, search: string): Task[] {
  const q = search.toLowerCase();
  const rangeStart = f.due ? startOfDay(f.due.start).getTime() : 0;
  const endDay = f.due ? startOfDay(f.due.end) : new Date(0);
  endDay.setDate(endDay.getDate() + 1);
  const rangeEnd = endDay.getTime();
  return tasks.filter((t) => {
    if (f.status !== null && t.status !== f.status) return false;
    if (f.priority !== null && t.priority !== f.priority) return false;
    if (f.due) {
      const d = dueMs(t);
      if (d === null || d < rangeStart || d >= rangeEnd) return false;
    }
    if (f.assignedBy && t.createdBy !== f.assignedBy) return false;
    if (f.assignedTo.length > 0 && !t.assignedTo.some((a) => f.assignedTo.includes(a))) return false;
    if (q && !t.title.toLowerCase().includes(q) && !t.description.toLowerCase().includes(q)) return false;
    if (f.recurring !== null && t.isRecurring !== (f.recurring === "recurring")) return false;
    if (f.labels.length > 0 && !t.labels.some((l) => f.labels.includes(l))) return false;
    return true;
  });
}

/**
 * _applyTabFilter. Today runs from today's first instant (included — Flutter
 * left out tasks due exactly at midnight, which every date-picker due date
 * is) to tomorrow's. Offered maps the takeable offers onto the filtered list.
 */
export function applyTab(tasks: Task[], tab: TabKey, uid: string, now: Date, takeable: TradeState[]): Task[] {
  switch (tab) {
    case "my_tasks":
      return tasks.filter((t) => t.assignedTo.includes(uid) && !t.isArchived && !t.isDraft);
    case "today": {
      const start = startOfDay(now);
      const end = new Date(start);
      end.setDate(end.getDate() + 1);
      return tasks.filter((t) => {
        if (t.isArchived || t.isDraft) return false;
        const d = dueMs(t);
        return d !== null && d >= start.getTime() && d < end.getTime();
      });
    }
    case "drafts":
      return tasks.filter((t) => t.isDraft && !t.isArchived && t.createdBy === uid);
    case "offered": {
      const byId = new Map(tasks.map((t) => [t.id, t]));
      return takeable.map((s) => byId.get(s.taskId)).filter((t): t is Task => !!t);
    }
    case "all":
    default:
      return tasks.filter((t) => !t.isArchived && !t.isDraft);
  }
}

/** Every label on the loaded tasks, in first-seen order, for the Labels filter. */
export function allLabels(tasks: Task[]): string[] {
  const seen = new Set<string>();
  for (const t of tasks) for (const l of t.labels) seen.add(l);
  return [...seen];
}

export function summaryCounts(tasks: Task[]): { total: number; open: number; done: number } {
  return {
    total: tasks.length,
    open: tasks.filter((t) => t.status === "todo" || t.status === "inProgress").length,
    done: tasks.filter((t) => t.status === "done").length,
  };
}

export const isOverdue = (t: Task, now: Date) => !!t.dueDate && tsMillis(t.dueDate) < now.getTime() && t.status !== "done";

/** Due date chip of the filter: "MMM d - MMM d". */
export const dueRangeText = (r: DueRange) => `${formatDate(r.start, "MMM d")} - ${formatDate(r.end, "MMM d")}`;

// ─── Names ─────────────────────────────────────────────────────────────────

/**
 * _fetchUserNameIfMissing: full name; else the e-mail's local part in title
 * case (john.doe@x → John Doe); else "User abcdef...". Missing document →
 * "Unknown User".
 */
export function listNameOf(userId: string, data: Data | null): string {
  if (!data) return "Unknown User";
  const full = fullNameOf(data);
  if (full) return full;
  const email = String(data["e-mail"] ?? data.email ?? "");
  if (email && email.includes("@")) {
    return email
      .split("@")[0]
      .split(".")
      .map((s) => (s ? s[0].toUpperCase() + s.slice(1) : ""))
      .join(" ");
  }
  return `User ${userId.slice(0, 6)}...`;
}

/**
 * TaskDetailsView._fetchUserDisplayName fallbacks for a found document: full
 * name; e-mail local part in title case (or the e-mail as is); displayName /
 * name; the reference cut to 12 characters.
 */
export function detailNameOf(ref: string, data: Data): string {
  const full = fullNameOf(data);
  if (full) return full;
  const email = String(data["e-mail"] ?? data.email ?? "");
  if (email) {
    if (!email.includes("@")) return email;
    return email
      .split("@")[0]
      .split(".")
      .map((s) => (s ? s[0].toUpperCase() + s.slice(1) : ""))
      .join(" ");
  }
  const dn = String(data.displayName ?? data.name ?? "").trim();
  if (dn) return dn;
  return ref.length > 12 ? `${ref.slice(0, 12)}…` : ref;
}

/** Row avatars: one → full name; two → first names; more → "First +N". */
export function assigneeSummary(names: string[]): string {
  if (names.length === 0) return "";
  const first = (n: string) => n.split(" ")[0] ?? n;
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${first(names[0])}, ${first(names[1])}`;
  return `${first(names[0])} +${names.length - 1}`;
}

/** Avatar letter: the name's first character (Flutter shows one letter). */
export const initialsOf = (name: string): string => (name.trim()[0] ?? "?").toUpperCase();

/** A user from the `users` collection for the pickers (AppUser.fromFirestore). */
export type PickUser = { id: string; name: string; email: string; role: string; data: Data };

export function pickUserOf(id: string, data: Data): PickUser | null {
  if (data.is_active === false) return null;
  const full = `${String(data.first_name ?? "")} ${String(data.last_name ?? "")}`.trim();
  const email = String(data["e-mail"] ?? data.email ?? "");
  const name = full || String(data.name ?? "") || email || "Unknown User";
  return { id, name, email, role: String(data.user_type ?? data.role ?? ""), data };
}

/** Picker search over name, e-mail, phone, ids, codes and role (AppSearch). */
export function pickUserMatches(user: PickUser, query: string): boolean {
  if (!query.trim()) return true;
  const fields = searchFieldsOfMap({ ...user.data, name: user.name, role: user.role }, user.id);
  return appSearchMatches(query, fields);
}

// ─── Trading (TaskTradeState) ──────────────────────────────────────────────

export type TradeState = {
  taskId: string;
  assignedTo: string[];
  isOpen: boolean;
  /** Present only while the task is open (an offer on a closed task does not count). */
  offer: TaskOffer | null;
};

export function tradeStateOf(taskId: string, data: Data): TradeState {
  const raw = data.assignedTo;
  const assignedTo = Array.isArray(raw) ? raw.map((v) => String(v)) : typeof raw === "string" ? [raw] : [];
  const isOpen = data.status !== statusValue("done") && data.isArchived !== true && data.isDraft !== true;
  return { taskId, assignedTo, isOpen, offer: isOpen ? parseOffer(data) : null };
}

/** The trade view of a task already read (same rules as tradeStateOf on its document). */
export function tradeStateOfTask(t: Task): TradeState {
  const isOpen = t.statusRaw !== statusValue("done") && !t.isArchivedRaw && !t.isDraftRaw;
  return { taskId: t.id, assignedTo: t.tradeAssignees, isOpen, offer: isOpen ? t.offer : null };
}

export const TASK_DECISION_LABELS: Record<string, string> = {
  "task.created": "Created task",
  "task.deleted": "Deleted task",
  "task.archived": "Archived task",
  "task.restored": "Restored task",
  "task.assignees_changed": "Changed task assignees",
  "task.due_date_changed": "Changed task due date",
  "task.status_changed": "Changed task status",
};

export const canOffer = (s: TradeState, uid: string) => s.isOpen && !s.offer && s.assignedTo.includes(uid);
export const canWithdraw = (s: TradeState, uid: string) => !!s.offer && s.offer.offeredBy === uid;
export const canTake = (s: TradeState, uid: string) => !!s.offer && s.offer.offeredBy !== uid;

/** Offers this leader can take, earliest offer first (no time last). */
export function takeableBy(states: TradeState[], uid: string): TradeState[] {
  return states
    .filter((s) => canTake(s, uid))
    .sort((a, b) => {
      const at = a.offer!.offeredAt;
      const bt = b.offer!.offeredAt;
      if (!at || !bt) return !at ? 1 : -1;
      return tsMillis(at) - tsMillis(bt);
    });
}

/** The taker replaces the offerer in place; no one is listed twice; the taker is always on. */
export function assigneesAfterTakeOver(assignedTo: string[], offererUid: string, takerUid: string): string[] {
  const takerAlreadyOn = assignedTo.includes(takerUid);
  const result: string[] = [];
  for (const a of assignedTo) {
    if (a === offererUid && offererUid !== takerUid) {
      if (!takerAlreadyOn && !result.includes(takerUid)) result.push(takerUid);
      continue;
    }
    if (!result.includes(a)) result.push(a);
  }
  if (!result.includes(takerUid)) result.push(takerUid);
  return result;
}

export type TradeFailure = "noLongerOffered" | "notOpen" | "notAssigned" | "notFound" | "failed";

export const TRADE_FAILURE_TEXT: Record<TradeFailure, string> = {
  noLongerOffered: "This task is not on offer.",
  notOpen: "A finished or archived task cannot be offered.",
  notAssigned: "Only someone assigned to this task can offer it.",
  notFound: "This task does not exist.",
  failed: "That did not work. Please try again.",
};

export const tookComment = (taker: string, offerer: string) => `${taker} took this task from ${offerer}.`;

export const takeConfirmText = (title: string, offererName: string) =>
  offererName ? `"${title}" becomes your task in place of ${offererName}.` : `"${title}" becomes your task.`;

// ─── View tracking (TaskService.recordTaskDetailViewed) ────────────────────

export function assigneeSlotMatches(slot: string, uid: string, email: string | null): boolean {
  const a = slot.trim();
  if (!a) return false;
  const u = uid.trim();
  if (a === u || a.toLowerCase() === u.toLowerCase()) return true;
  const em = email?.trim().toLowerCase();
  return !!em && a.includes("@") && a.toLowerCase() === em;
}

/**
 * The patch the "opened" transaction writes, or null when nothing changes.
 * `server` stands for FieldValue.serverTimestamp(), `nowTs` for Timestamp.now().
 */
export function viewPatch(data: Data, uid: string, email: string | null, server: unknown, nowTs: unknown): Data | null {
  // Flutter's `assignedTo as List?` throws on a legacy single string and the
  // whole transaction is dropped.
  if (data.assignedTo != null && !Array.isArray(data.assignedTo)) return null;
  const patch: Data = {};
  if (data.firstViewedAt == null) patch.firstViewedAt = server;
  const slots = Array.isArray(data.assignedTo) ? data.assignedTo.map((v) => String(v)) : [];
  const isAssignee = slots.some((s) => assigneeSlotMatches(s, uid, email));
  if (isAssignee && data.firstOpenedAt == null) patch.firstOpenedAt = server;
  if (isAssignee) {
    const prev = data.assigneeFirstOpenedAt;
    const map: Data = prev && typeof prev === "object" ? { ...(prev as Data) } : {};
    const keys = new Set<string>([uid.trim()]);
    for (const raw of slots) {
      const a = raw.trim();
      if (!a) continue;
      if (assigneeSlotMatches(a, uid, email)) {
        keys.add(a);
        if (a.includes("@")) keys.add(a.toLowerCase());
      }
    }
    let changed = false;
    for (const k of keys) {
      if (k && !(k in map)) {
        map[k] = nowTs;
        changed = true;
      }
    }
    if (changed) patch.assigneeFirstOpenedAt = map;
  }
  return Object.keys(patch).length ? patch : null;
}

export function isTaskCreator(task: Pick<Task, "createdBy">, uid: string, email: string | null): boolean {
  const c = task.createdBy.trim();
  if (!c) return false;
  if (c === uid.trim()) return true;
  const em = email?.trim().toLowerCase();
  return !!em && c.includes("@") && c.toLowerCase() === em;
}

/** Creator box: the open time for one assignee slot (exact key, then case-insensitive). */
export function openedAtFor(map: Record<string, Ts>, slot: string): Ts | null {
  const a = slot.trim();
  if (!a) return null;
  if (map[a]) return map[a];
  const lower = a.toLowerCase();
  for (const [k, v] of Object.entries(map)) if (k.toLowerCase() === lower) return v;
  return null;
}

// ─── Attachments (FileAttachmentService) ───────────────────────────────────

export const MAX_FILE_SIZE = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = [
  "pdf", "doc", "docx", "txt", "rtf",
  "xls", "xlsx", "csv",
  "ppt", "pptx",
  "jpg", "jpeg", "png", "gif", "bmp",
  "mp4", "avi", "mov", "wmv",
  "mp3", "wav", "aac",
  "zip", "rar", "7z",
];

/** file_picker's `extension`: the text after the last dot of the name, as typed. */
export const extensionOf = (name: string): string => {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1) : "";
};

export const fileAllowed = (name: string, size: number) =>
  size <= MAX_FILE_SIZE && ALLOWED_EXTENSIONS.includes(extensionOf(name).toLowerCase());

export const NO_VALID_FILES = "No valid files selected. Please ensure files are under 10MB and of supported types.";

const CONTENT_TYPES: Record<string, string> = {
  pdf: "application/pdf",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  rtf: "application/rtf",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  csv: "text/csv",
  ppt: "application/vnd.ms-powerpoint",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  bmp: "image/bmp",
  mp4: "video/mp4",
  avi: "video/x-msvideo",
  mov: "video/quicktime",
  wmv: "video/x-ms-wmv",
  mp3: "audio/mpeg",
  wav: "audio/wav",
  aac: "audio/aac",
  zip: "application/zip",
  rar: "application/vnd.rar",
  "7z": "application/x-7z-compressed",
};

export const contentTypeOf = (ext: string) => CONTENT_TYPES[ext.toLowerCase()] ?? "application/octet-stream";

export function fileIcon(ext: string): string {
  const e = ext.toLowerCase();
  if (e === "pdf") return "📄";
  if (e === "doc" || e === "docx") return "📝";
  if (e === "txt" || e === "rtf") return "📃";
  if (["xls", "xlsx", "csv", "ppt", "pptx"].includes(e)) return "📊";
  if (["jpg", "jpeg", "png", "gif", "bmp"].includes(e)) return "🖼️";
  if (["mp4", "avi", "mov", "wmv"].includes(e)) return "🎥";
  if (["mp3", "wav", "aac"].includes(e)) return "🎵";
  if (["zip", "rar", "7z"].includes(e)) return "🗜️";
  return "📎";
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}

// ─── Multi-create ──────────────────────────────────────────────────────────

/** "HH:mm" from an `<input type="time">` value or hours/minutes. */
export const hhmm = (h: number, m: number) => `${pad(h)}:${pad(m)}`;

export type MultiRow = {
  title: string;
  description: string;
  assignedTo: string[];
  priority: TaskPriority;
  startDate: Date | null;
  dueDate: Date | null;
  location: string;
  startTime: string | null;
  endTime: string | null;
  labels: string[];
  subTasks: string[];
};

export const blankMultiRow = (): MultiRow => ({
  title: "",
  description: "",
  assignedTo: [],
  priority: "medium",
  startDate: null,
  dueDate: null,
  location: "",
  startTime: null,
  endTime: null,
  labels: [],
  subTasks: [],
});

/** First problem with the rows, or null. */
export function multiRowsProblem(rows: MultiRow[]): string | null {
  if (rows.length === 0) return "Please add at least one task";
  for (let i = 0; i < rows.length; i++) {
    if (!rows[i].title.trim()) return `Task ${i + 1}: Please enter a title`;
    if (rows[i].assignedTo.length === 0) return `Task ${i + 1}: Please assign to at least one user`;
  }
  return null;
}

// ─── Cutover switch ────────────────────────────────────────────────────────

export const ADMIN_TASKS_CUTOVER_DOC = { collection: "settings", id: "admin_tasks_web_cutover" } as const;

/**
 * settings/admin_tasks_web_cutover { mode: off | allowlist | all, adminIds }.
 * Fails closed: no document, an unknown mode or an empty uid keeps the admin
 * on the Flutter Tasks screen. Mirrors AdminTasksWebCutover.allows in Dart.
 */
export function adminTasksCutoverAllows(data: Data | null | undefined, uid: string): boolean {
  if (!data || !uid) return false;
  const mode = String(data.mode ?? "off").trim().toLowerCase();
  if (mode === "all") return true;
  if (mode !== "allowlist") return false;
  const ids = data.adminIds;
  return Array.isArray(ids) && ids.map(String).includes(uid);
}
