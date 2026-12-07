/**
 * Send Notification (lib/features/notifications/screens/send_notification_screen.dart)
 * as pure logic: who can be picked, how the list filters, what the
 * sendAdminNotification callable receives, and the two read-only Zoom panels.
 */
import { appSearchMatches } from "./appSearch.ts";

type Data = Record<string, unknown>;

export type RecipientType = "individual" | "role" | "selected";
export type NotifyRole = "teacher" | "student" | "parent" | "admin";

export const NOTIFY_ROLES: readonly { value: NotifyRole; label: string }[] = [
  { value: "teacher", label: "Teachers" },
  { value: "student", label: "Students" },
  { value: "parent", label: "Parents" },
  { value: "admin", label: "Admins" },
];

export type NotifyUser = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  countryCode: string;
  phone: string;
  userType: string;
  kioskCode: string;
};

const str = (value: unknown, fallback = ""): string => (value === null || value === undefined ? fallback : String(value));

/** The Employee fields the Flutter screen builds from each active user. */
export function notifyUserFromDoc(id: string, data: Data): NotifyUser {
  return {
    id,
    email: str(data["e-mail"] ?? data.email),
    firstName: str(data.first_name),
    lastName: str(data.last_name),
    countryCode: str(data.country_code, "+1"),
    phone: str(data.phone_number),
    userType: str(data.user_type),
    kioskCode: str(data.kiosk_code),
  };
}

/** Dart String.compareTo on "first last" (code units, case-sensitive). */
export function sortNotifyUsers(users: NotifyUser[]): NotifyUser[] {
  const key = (u: NotifyUser) => `${u.firstName} ${u.lastName}`;
  return [...users].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    return ka < kb ? -1 : ka > kb ? 1 : 0;
  });
}

/** _filterUsers: AppSearch over names, email, phones and ids, plus the role filter. */
export function filterNotifyUsers(users: NotifyUser[], query: string, role: NotifyRole | null): NotifyUser[] {
  const q = query.toLowerCase();
  if (!q && role === null) return users;
  return users.filter((user) => {
    const matchesSearch = appSearchMatches(q, {
      names: [`${user.firstName} ${user.lastName}`, `${user.lastName} ${user.firstName}`],
      emails: [user.email],
      phones: [user.phone, `${user.countryCode}${user.phone}`],
      ids: [user.id, "", user.kioskCode],
    });
    return matchesSearch && (role === null || user.userType === role);
  });
}

export type ComposeState = {
  recipientType: RecipientType;
  /** One value shared by the role dropdown and the list's role filter, as in Flutter. */
  role: NotifyRole | null;
  selectedIds: string[];
};

/**
 * Changing "Send to". Same as Flutter, with one fix: going back to Individual
 * keeps only the person the radio shows, where Flutter kept every ticked id and
 * sent to all of them.
 */
export function changeRecipientType(state: ComposeState, next: RecipientType): ComposeState {
  if (next === "role") return { recipientType: next, role: state.role, selectedIds: [] };
  return { recipientType: next, role: null, selectedIds: next === "individual" ? state.selectedIds.slice(0, 1) : state.selectedIds };
}

/** Tapping a person in the list. */
export function toggleRecipient(state: ComposeState, id: string): string[] {
  if (state.recipientType === "individual") return [id];
  return state.selectedIds.includes(id) ? state.selectedIds.filter((x) => x !== id) : [...state.selectedIds, id];
}

export type ComposeErrors = { title?: string; body?: string; role?: string };

/** The form validators (shown under the fields), run before the recipient check. */
export function composeErrors(state: ComposeState, title: string, body: string): ComposeErrors {
  const errors: ComposeErrors = {};
  if (state.recipientType === "role" && state.role === null) errors.role = "Please select a role";
  if (!title.trim()) errors.title = "Please enter a title";
  if (!body.trim()) errors.body = "Please enter a message";
  return errors;
}

/** The snackbar check after the form validates. */
export function recipientProblem(state: ComposeState): string | null {
  if (state.recipientType !== "role" && state.selectedIds.length === 0) return "Please select at least one recipient";
  if (state.recipientType === "role" && state.role === null) return "Please select a role";
  return null;
}

/** Exactly what Flutter passes to sendAdminNotification. */
export function sendPayload(state: ComposeState, title: string, body: string, sendEmail: boolean, adminId: string) {
  return {
    recipientType: state.recipientType,
    recipientRole: state.role,
    recipientIds: [...state.selectedIds],
    notificationTitle: title.trim(),
    notificationBody: body.trim(),
    sendEmail,
    adminId,
  };
}

export type SendResults = { totalRecipients: unknown; fcmSuccess: unknown; fcmFailed: unknown; emailsSent: unknown; emailsFailed: unknown };

export const ROLE_COLORS: Readonly<Record<string, string>> = {
  admin: "#EF4444",
  teacher: "#3B82F6",
  student: "#10B981",
  parent: "#F59E0B",
};

export const roleColor = (role: string): string => ROLE_COLORS[role] ?? "#6B7280";

/** _getRoleName: English, as in Flutter. */
export function roleName(role: string): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "teacher":
      return "Teacher";
    case "student":
      return "Student";
    case "parent":
      return "Parent";
    default:
      return role;
  }
}

export const avatarLetter = (user: NotifyUser): string => (user.firstName ? user.firstName[0].toUpperCase() : "?");

// --- Zoom panels (read-only) -------------------------------------------------

export const ADMIN_NOTIFICATIONS_COLLECTION = "admin_notifications";
export const ADMIN_NOTIFICATIONS_LIMIT = 25;

export function capacityForecasts(docs: Data[]): Data[] {
  return docs.filter((d) => d.type === "zoom_hub_capacity_forecast" && d.resolved !== true && d.open !== false).slice(0, 3);
}

export function guardrailAttempts(docs: Data[]): Data[] {
  return docs.filter((d) => d.type === "zoom_hub_shift_guardrail").slice(0, 5);
}

function asDate(raw: unknown): Date | null {
  if (raw instanceof Date) return raw;
  if (raw && typeof raw === "object" && typeof (raw as { toDate?: unknown }).toDate === "function") {
    return (raw as { toDate: () => Date }).toDate();
  }
  return null;
}

const isTimestamp = (value: unknown) => asDate(value) !== null;

/** _formatAttemptTimestamp: local "yyyy-MM-dd HH:mm". */
export function formatAttemptTimestamp(raw: unknown): string {
  const date = asDate(raw);
  if (!date) return "Time unavailable";
  const two = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** _formatAttemptValue. */
export function formatAttemptValue(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (isTimestamp(value)) return formatAttemptTimestamp(value);
  if (Array.isArray(value)) return value.map(formatAttemptValue).filter((item) => item !== "").join(", ");
  if (typeof value === "object") {
    return Object.entries(value as Data)
      .map(([key, item]) => `${key}: ${formatAttemptValue(item)}`)
      .join("\n");
  }
  return String(value);
}

const shiftAttemptOf = (data: Data): Data => (data.shiftAttempt && typeof data.shiftAttempt === "object" ? (data.shiftAttempt as Data) : {});

export function guardrailCard(data: Data) {
  const attempt = shiftAttemptOf(data);
  return {
    className: str(attempt.customName ?? attempt.subjectDisplayName ?? attempt.subjectName ?? "Zoom class"),
    teacher: str(attempt.teacherName ?? data.teacherName ?? "Unknown teacher"),
    actor: str(data.attemptedByName ?? data.attemptedByEmail ?? data.attemptedByUid ?? "Unknown admin"),
    when: formatAttemptTimestamp(data.createdAt ?? data.created_at),
  };
}

export function guardrailDetails(data: Data) {
  return {
    attemptedBy: str(data.attemptedByName),
    email: str(data.attemptedByEmail),
    operation: str(data.operation),
    when: formatAttemptTimestamp(data.createdAt ?? data.created_at),
    warning: formatAttemptValue(data.guardrailMessage),
    entries: Object.entries(shiftAttemptOf(data)).map(([key, value]) => `${key}: ${formatAttemptValue(value)}`),
  };
}

export function forecastCard(data: Data) {
  const count = data.problemCount ?? 0;
  return {
    title: `${str(count)} future Zoom risk${count === 1 ? "" : "s"}`,
    through: `Through ${str(data.horizonEnd)}`,
    body: str(data.body ?? "Review Zoom schedule risk."),
  };
}

export function forecastDetails(data: Data) {
  const problems = Array.isArray(data.problems) ? data.problems : [];
  return {
    when: formatAttemptTimestamp(data.createdAt ?? data.created_at),
    horizon: `${str(data.horizonStart)} to ${str(data.horizonEnd)}`,
    problemCount: str(data.problemCount ?? problems.length),
    summary: formatAttemptValue(data.summary),
    problems: problems.map((problem, index) => `${index + 1}. ${formatAttemptValue(problem)}`),
  };
}
