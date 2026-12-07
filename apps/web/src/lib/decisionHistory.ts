/**
 * Decision history (lib/features/audit/screens/decision_history_screen.dart and
 * lib/core/widgets/decision_history_card.dart) as pure logic, so the Next page
 * shows the same events, labels and people as the Flutter screen.
 */
import { appSearchMatches } from "./appSearch.ts";

type Data = Record<string, unknown>;

export type DecisionEvent = {
  id: string;
  entityType: string;
  entityId: string;
  entityLabel: string;
  action: string;
  actorUid: string;
  actorName: string;
  actorEmail: string;
  actorRole: string;
  actorKind: string;
  recordedAt: Date | null;
};

export const DECISION_HISTORY_COLLECTION = "decision_audit_events";
export const DECISION_HISTORY_LIMIT = 200;

/** Dart `(a ?? b ?? '').toString()`. */
const text = (data: Data, snake: string, camel?: string): string => {
  const value = data[snake] ?? (camel ? data[camel] : undefined);
  return value === null || value === undefined ? "" : String(value);
};

function toDate(value: unknown): Date | null {
  if (value instanceof Date) return value;
  if (value && typeof value === "object" && typeof (value as { toDate?: unknown }).toDate === "function") {
    return (value as { toDate: () => Date }).toDate();
  }
  if (typeof value === "string") {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

/** DecisionAuditEvent.fromMap: snake_case first, camelCase second. */
export function decisionEventFromMap(data: Data, id = ""): DecisionEvent {
  return {
    id,
    entityType: text(data, "entity_type", "entityType"),
    entityId: text(data, "entity_id", "entityId"),
    entityLabel: text(data, "entity_label", "entityLabel"),
    action: text(data, "action"),
    actorUid: text(data, "actor_uid", "actorUid"),
    actorName: text(data, "actor_name", "actorName"),
    actorEmail: text(data, "actor_email", "actorEmail"),
    actorRole: text(data, "actor_role", "actorRole"),
    actorKind: text(data, "actor_kind", "actorKind"),
    recordedAt: toDate(data.recorded_at ?? data.recordedAt),
  };
}

/** The twelve entity chips, in Flutter's order, with their English labels. */
export const DECISION_ENTITY_FILTERS: readonly { value: string; label: string }[] = [
  { value: "all", label: "All decisions" },
  { value: "user", label: "Users" },
  { value: "shift", label: "Shifts" },
  { value: "invoice", label: "Invoices" },
  { value: "timesheet", label: "Timesheets" },
  { value: "application", label: "Applications" },
  { value: "task", label: "Tasks" },
  { value: "form_response", label: "Forms" },
  { value: "no_show", label: "No-show reviews" },
  { value: "enrollment", label: "Enrollments" },
  { value: "audit", label: "Audits" },
  { value: "setting", label: "Settings" },
];

/** matchesDecisionHistoryEvent. */
export function matchesDecisionEvent(event: DecisionEvent, query: string, entityFilter: string): boolean {
  if (entityFilter !== "all" && event.entityType !== entityFilter) return false;
  return appSearchMatches(query, {
    names: [event.actorName],
    emails: [event.actorEmail],
    ids: [event.actorUid, event.entityId],
    additionalValues: [event.entityLabel, event.action, event.actorRole],
  });
}

/** decisionAuditActionLabel: English labels from app_en.arb; anything else is "Decision". */
export const DECISION_ACTION_LABELS: Readonly<Record<string, string>> = {
  "user.created": "Created user",
  "user.archived": "Archived user",
  "user.restored": "Restored user",
  "user.deleted": "Permanently deleted user",
  "user.role_changed": "Changed user role",
  "user.guardian_links_changed": "Changed parent or guardian links",
  "shift.created": "Created shift",
  "shift.deleted": "Deleted shift",
  "shift.cancelled": "Cancelled shift",
  "shift.published": "Published shift",
  "shift.unpublished": "Unpublished shift",
  "shift.rescheduled": "Rescheduled shift",
  "shift.teacher_changed": "Changed assigned teacher",
  "shift.students_changed": "Changed assigned students",
  "shift.recording_permission_changed": "Changed recording permission",
  "invoice.created": "Created invoice",
  "invoice.deleted": "Deleted invoice",
  "invoice.paid": "Marked invoice paid",
  "invoice.cancelled": "Cancelled invoice",
  "invoice.reopened": "Reopened invoice",
  "invoice.amount_changed": "Changed invoice amount",
  "invoice.due_date_changed": "Changed invoice due date",
  "invoice.cutoff_changed": "Changed access cutoff",
  "invoice.payment_recorded": "Recorded payment",
  "timesheet.deleted": "Deleted timesheet",
  "timesheet.approved": "Approved timesheet",
  "timesheet.rejected": "Rejected timesheet",
  "timesheet.reopened": "Reopened timesheet",
  "timesheet.edit_approved": "Approved timesheet edit",
  "timesheet.edit_rejected": "Rejected timesheet edit",
  "timesheet.payment_changed": "Changed timesheet payment",
  "application.deleted": "Deleted application",
  "application.approved": "Approved application",
  "application.rejected": "Rejected application",
  "application.status_changed": "Changed application status",
  "task.created": "Created task",
  "task.deleted": "Deleted task",
  "task.archived": "Archived task",
  "task.restored": "Restored task",
  "task.assignees_changed": "Changed task assignees",
  "task.due_date_changed": "Changed task due date",
  "task.status_changed": "Changed task status",
  "form_response.deleted": "Deleted form response",
  "form_response.accepted": "Accepted form response",
  "form_response.rejected": "Rejected form response",
  "form_response.review_reset": "Reset form review",
  "form_response.review_changed": "Changed form review status",
  "no_show.deleted": "Deleted no-show report",
  "no_show.reviewed": "Reviewed no-show alert",
  "no_show.reopened": "Reopened no-show alert",
  "enrollment.deleted": "Deleted enrollment",
  "enrollment.archived": "Archived enrollment",
  "enrollment.restored": "Restored enrollment",
  "enrollment.matched": "Matched enrollment",
  "enrollment.status_changed": "Changed enrollment status",
  "enrollment.parent_link_changed": "Changed linked parent",
  "audit.deleted": "Deleted audit",
  "audit.status_changed": "Changed audit status",
  "audit.review_changed": "Changed audit review",
  "audit.compensation_changed": "Changed audit compensation",
  "setting.created": "Created system setting",
  "setting.deleted": "Deleted system setting",
  "setting.changed": "Changed system setting",
};

export function decisionActionLabel(action: string): string {
  return Object.prototype.hasOwnProperty.call(DECISION_ACTION_LABELS, action) ? DECISION_ACTION_LABELS[action] : "Decision";
}

export type DecisionActor = { kind: "system" } | { kind: "unknown" } | { kind: "person"; name: string };

/** _decisionActorDisplayName. */
export function decisionActor(event: DecisionEvent): DecisionActor {
  const kind = event.actorKind.trim().toLowerCase();
  const name = event.actorName.trim();
  const technical = `${event.actorUid} ${event.actorEmail} ${name}`.toLowerCase();
  const isSystem =
    kind === "system" ||
    technical.includes("gserviceaccount.com") ||
    technical.includes("firebase-adminsdk") ||
    technical.includes("compute@developer");
  if (isSystem) return { kind: "system" };
  const looksLikePhone = /^\+?[0-9][0-9 ()-]{6,}$/.test(name);
  const looksLikeEmail = /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(name);
  if (name && !looksLikePhone && !looksLikeEmail) return { kind: "person", name };
  return { kind: "unknown" };
}

/** _decisionActorTechnicalDetails, without the leading "Technical details" label. */
export function decisionTechnicalDetails(event: DecisionEvent): string[] {
  const details: string[] = [];
  const email = event.actorEmail.trim();
  const role = event.actorRole.trim();
  const uid = event.actorUid.trim();
  if (email && !event.actorEmail.toLowerCase().includes("gserviceaccount.com")) details.push(email);
  if (role) details.push(role);
  if (uid && !event.actorUid.toLowerCase().includes("gserviceaccount.com")) details.push(uid);
  return details;
}

/** The entity label is shown when present and not just the record id. */
export function readableEntityLabel(event: DecisionEvent): string {
  const label = event.entityLabel.trim();
  return label && label !== event.entityId.trim() ? label : "";
}

/** DateFormat.yMMMd(locale).add_jm() in local time: "Dec 6, 2026 3:04 PM" / "6 déc. 2026 15:04". */
export function decisionDateLabel(date: Date | null, locale: "en" | "fr"): string {
  if (!date) return "";
  const tag = locale === "fr" ? "fr-FR" : "en-US";
  const day = new Intl.DateTimeFormat(tag, { year: "numeric", month: "short", day: "numeric" }).format(date);
  const time = new Intl.DateTimeFormat(tag, { hour: "numeric", minute: "2-digit" }).format(date);
  return `${day} ${time}`;
}
