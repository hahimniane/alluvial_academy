/**
 * Pure rules for the admin console (/admin/): the menu, which screens are
 * pages here and which are still shown by the Flutter app in a hidden frame,
 * and the messages between them. No Firebase here, so it is unit-tested.
 *
 * The menu mirrors SidebarConfig._getAdminStructure (same ids, order, labels
 * and colours), because the saved layout on each admin's browser names them.
 */
import { adminCutoverAllows } from "./adminWebCutover.ts";

type Data = Record<string, unknown>;

// ─── Switch ────────────────────────────────────────────────────────────────

/** settings/admin_shell_web_cutover; the Flutter app reads it too (AdminWebCutover.shell). */
export const ADMIN_SHELL_DOC = "admin_shell_web_cutover";

export const adminShellAllows = (data: Data | null | undefined, uid: string): boolean => adminCutoverAllows(data, uid);

export const isAdminRole = (role: string): boolean => role === "admin" || role === "super_admin";

/** The admin role this account acts as here, or null when it holds none. */
export function adminRoleOf(roles: readonly string[], activeRole: string): string | null {
  if (isAdminRole(activeRole)) return activeRole;
  return roles.find(isAdminRole) ?? null;
}

// ─── Menu ──────────────────────────────────────────────────────────────────

/** `page`: the Next.js page. `flutter`: shown by the Flutter app in its frame. */
export type AdminScreenSource = { page: string } | { flutter: true };

export type AdminMenuItem = {
  id: string;
  label: string;
  /** French label; absent where the app shows English in both languages. */
  fr?: string;
  /** The screen number the Flutter dashboard uses. */
  index: number;
  color: string;
  source: AdminScreenSource;
};

export type AdminMenuSection = { id: string; title: string; fr?: string; items: readonly AdminMenuItem[] };

const page = (path: string): AdminScreenSource => ({ page: `/admin/${path}/` });
const flutter: AdminScreenSource = { flutter: true };

export const ADMIN_MENU: readonly AdminMenuSection[] = [
  {
    id: "overview",
    title: "Overview",
    fr: "Aperçu général",
    items: [{ id: "dashboard", label: "Dashboard", fr: "Tableau de bord", index: 0, color: "#0386FF", source: page("home") }],
  },
  {
    id: "people",
    title: "People",
    fr: "Personnes",
    items: [
      { id: "users", label: "Users", fr: "Comptes", index: 1, color: "#10B981", source: page("users") },
      { id: "student_attendance", label: "Student Attendance", fr: "Présence des élèves", index: 34, color: "#2563EB", source: page("student-attendance") },
      { id: "enrollment", label: "Student Applicants", fr: "Candidats étudiants", index: 16, color: "#8B5CF6", source: page("student-applicants") },
      { id: "applications", label: "Teacher Applicants", fr: "Candidats enseignants", index: 17, color: "#F59E0B", source: page("teacher-applicants") },
    ],
  },
  {
    id: "operations",
    title: "Operations",
    fr: "Opérations",
    items: [
      { id: "my_shifts", label: "My Shifts", fr: "Mes cours", index: 4, color: "#059669", source: flutter },
      { id: "available_shifts", label: "Available shifts", fr: "Créneaux disponibles", index: 40, color: "#7C3AED", source: flutter },
      { id: "time_clock", label: "Time Clock", fr: "Pointage", index: 6, color: "#EF4444", source: flutter },
      { id: "shifts", label: "Shifts", fr: "Cours", index: 3, color: "#F59E0B", source: page("shifts") },
      { id: "timesheets", label: "Timesheets", fr: "Feuilles horaires", index: 7, color: "#8B5CF6", source: page("timesheets") },
      { id: "tasks", label: "Tasks", fr: "Tâches", index: 11, color: "#14B8A6", source: page("tasks") },
      // The page is ported, but generating, evaluating, reviewing and exporting
      // audits are Flutter dialogs, so the Flutter app frames it. Same for
      // Settings, Quiz Review and Classes (joining a class).
      { id: "audits", label: "Audits", fr: "Audits", index: 19, color: "#DC2626", source: flutter },
      { id: "decision_history", label: "Decision history", fr: "Historique des décisions", index: 37, color: "#4F46E5", source: page("decision-history") },
      { id: "no_show_alerts", label: "Class Presence", fr: "Présence en cours", index: 32, color: "#F59E0B", source: page("no-show-alerts") },
    ],
  },
  {
    id: "communication",
    title: "Communication",
    fr: "Communication",
    items: [
      { id: "chat", label: "Chat", fr: "Chat", index: 5, color: "#A646F2", source: page("chat") },
      { id: "zoom", label: "Classes", fr: "Cours", index: 12, color: "#2D8CFF", source: flutter },
      { id: "recordings", label: "Recordings", fr: "Enregistrements", index: 26, color: "#0E72ED", source: page("recordings") },
      { id: "surah_podcasts", label: "Surah Podcasts", fr: "Podcasts des Sourates", index: 27, color: "#0E72ED", source: page("surah-podcasts") },
      { id: "quran", label: "Quran", fr: "Coran", index: 39, color: "#0E7490", source: flutter },
      { id: "curriculum_books", label: "Curriculum Books", fr: "Livres du programme", index: 30, color: "#0F766E", source: page("curriculum-books") },
      { id: "quiz_review", label: "Quiz Review", fr: "Révision des quiz", index: 35, color: "#6366F1", source: flutter },
      { id: "bayanah_live", label: "Bayanah Live", index: 38, color: "#0E7490", source: page("bayanah") },
      { id: "notifications", label: "Notifications", fr: "Notifications", index: 15, color: "#F43F5E", source: page("notifications") },
    ],
  },
  {
    id: "forms",
    title: "Forms",
    fr: "Formulaires",
    items: [
      { id: "form_builder", label: "Form Builder", fr: "Créateur de formulaires", index: 10, color: "#F97316", source: page("form-builder") },
      { id: "all_submissions", label: "All Submissions", fr: "Toutes les soumissions", index: 24, color: "#0EA5E9", source: page("all-submissions") },
      { id: "submit_form", label: "Submit Form", fr: "Soumettre le formulaire", index: 22, color: "#EC4899", source: flutter },
    ],
  },
  {
    id: "finance",
    title: "Finance",
    fr: "Finances",
    items: [{ id: "invoices", label: "Finance", fr: "Finances", index: 31, color: "#10B981", source: page("finance") }],
  },
  {
    id: "website",
    title: "Website",
    fr: "Site web",
    items: [{ id: "public_site_cms", label: "Pricing & public team", fr: "Tarifs & équipe (site public)", index: 28, color: "#059669", source: page("public-site-cms") }],
  },
  {
    id: "system",
    title: "System",
    fr: "Système",
    items: [{ id: "settings", label: "Settings", fr: "Paramètres", index: 18, color: "#6B7280", source: flutter }],
  },
];

export const ADMIN_ITEMS: readonly AdminMenuItem[] = ADMIN_MENU.flatMap((section) => section.items);
export const ADMIN_HOME_ID = "dashboard";

export const adminItem = (id: string | null | undefined): AdminMenuItem | undefined => ADMIN_ITEMS.find((item) => item.id === id);
export const adminItemByIndex = (index: number): AdminMenuItem | undefined => ADMIN_ITEMS.find((item) => item.index === index);
export const adminSectionOf = (id: string): AdminMenuSection | undefined => ADMIN_MENU.find((section) => section.items.some((item) => item.id === id));
export const isFlutterScreen = (item: AdminMenuItem): boolean => "flutter" in item.source;

/** Opens fresh on every visit (dashboard._onItemTapped, indexes 22 and 24). */
export const opensFresh = (id: string): boolean => id === "all_submissions" || id === "submit_form";

export const menuLabel = (entry: { label?: string; title?: string; fr?: string }, french: boolean): string =>
  (french && entry.fr) || entry.label || entry.title || "";

// ─── Address ───────────────────────────────────────────────────────────────

/** /admin/?screen=users; an unknown or missing screen is the dashboard. */
export function screenFromSearch(search: string): string {
  return adminItem(new URLSearchParams(search).get("screen"))?.id ?? ADMIN_HOME_ID;
}

export const screenHref = (id: string): string => (id === ADMIN_HOME_ID ? "/admin/" : `/admin/?screen=${encodeURIComponent(id)}`);

/** The frame address of a page, as the Flutter frames build it. */
export function frameSrc(path: string, frame: string, extra: Record<string, string> = {}): string {
  return `${path}?${new URLSearchParams({ embed: "1", frame, ...extra }).toString()}`;
}

// ─── Messages from the framed pages ────────────────────────────────────────

/**
 * What a framed page may ask of the frame around it. These are the requests
 * the Flutter frames answered (admin_home_web_messages.dart,
 * admin_all_submissions_web_frame_web.dart, admin_forms_builder_web_frame_web.dart,
 * admin_web_page_frame_web.dart).
 */
export type PageRequest =
  | { kind: "go"; screen: string }
  | { kind: "teacherAudit"; teacherId: string; yearMonth: string }
  | { kind: "overlay"; path: string; query: Record<string, string> }
  | { kind: "close"; toast: string };

const text = (value: unknown): string => (typeof value === "string" ? value : "");

export function parsePageRequest(raw: unknown): { frame: string; request: PageRequest } | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Data;
  const frame = text(data.frame);
  if (!frame) return null;
  const request = readRequest(data);
  return request ? { frame, request } : null;
}

function readRequest(data: Data): PageRequest | null {
  switch (`${text(data.source)}/${text(data.type)}`) {
    case "alluwal-admin-home/navigate": {
      const item = adminItemByIndex(Number(data.screenIndex));
      return item ? { kind: "go", screen: item.id } : null;
    }
    case "alluwal-admin-forms/openTeacherAudit": {
      const teacherId = text(data.teacherId);
      return teacherId ? { kind: "teacherAudit", teacherId, yearMonth: text(data.yearMonth) } : null;
    }
    case "alluwal-admin-forms/openCreateForm":
      return { kind: "overlay", path: "/admin/form-builder/", query: { view: "create" } };
    case "alluwal-admin-forms/close":
    case "alluwal-admin-page/close":
      return { kind: "close", toast: text(data.toast) };
    case "alluwal-admin-page/open": {
      if (data.screen !== "bayanahEvent") return null;
      const params = (data.params ?? {}) as Data;
      return { kind: "overlay", path: "/admin/bayanah/", query: { view: "event", eventId: text(params.eventId) } };
    }
    default:
      return null;
  }
}

// ─── Messages with the Flutter frame (lib/core/web_cutover/admin_pane.dart) ─

/** The frame's name is how the Flutter app knows it is a pane. */
export const PANE_NAME = "alluwal-admin-pane";

export type PaneCommand =
  | { type: "show"; screenIndex: number }
  | { type: "openTeacherAudit"; teacherId: string; yearMonth: string; token: string }
  | { type: "openProfile"; token: string }
  | { type: "openSettings"; token: string };

export const paneMessage = (command: PaneCommand) => ({ source: "alluwal-admin-shell", ...command });

export function parsePaneEvent(raw: unknown): { type: "ready" } | { type: "closed"; token: string } | null {
  if (!raw || typeof raw !== "object") return null;
  const data = raw as Data;
  if (data.source !== PANE_NAME) return null;
  if (data.type === "ready") return { type: "ready" };
  if (data.type === "closed") return { type: "closed", token: text(data.token) };
  return null;
}

// ─── Account ───────────────────────────────────────────────────────────────

export function adminDisplayName(data: Data): string {
  return `${text(data.first_name).trim()} ${text(data.last_name).trim()}`.trim() || "User";
}

/** Both names are needed, else "U" (dashboard._getInitials). */
export function adminInitials(data: Data): string {
  const first = text(data.first_name).trim();
  const last = text(data.last_name).trim();
  return first && last ? `${first[0]}${last[0]}`.toUpperCase() : "U";
}
