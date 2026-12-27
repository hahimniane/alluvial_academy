/**
 * Admin Audits page logic that is not hours/pay (see adminAuditPay.ts):
 * reading teacher and leader audits, the list's header figures, filters,
 * sorting, paging and period, the two CSV exports, the leader pay amounts,
 * and the audit summary message. Ports of
 *   - lib/features/audit/models/teacher_audit_full.dart (fromMap subset),
 *   - lib/features/audit/models/admin_audit.dart,
 *   - lib/features/audit/screens/admin_audit_screen.dart (list logic),
 *   - lib/features/audit/services/audit_performance_optimizer.dart (CSV),
 *   - lib/features/audit/services/admin_audit_csv_export.dart,
 *   - lib/features/audit/utils/usd_amount.dart,
 *   - lib/features/audit/services/audit_message_composer.dart,
 *   - lib/core/constants/penalty_reasons.dart (display).
 */

import { appSearchMatches, searchFieldsOfMap } from "./appSearch.ts";
import {
  buildClassLogRows,
  computeTotalsFromRows,
  coachLinesDelta,
  fixed,
  parsePaymentSummary,
  timestampToDate,
  totalAdvanceDeduction,
  isYearMonthAfterStrictPolicy,
  type ActivityTotals,
  type AuditPayInput,
  type PaymentSummary,
} from "./adminAuditPay.ts";

type Data = Record<string, unknown>;
const isRecord = (v: unknown): v is Data => !!v && typeof v === "object" && !Array.isArray(v);
/** Dart `data['x'] ?? fallback` for a String field. */
const str = (v: unknown, fallback = ""): string => (typeof v === "string" ? v : v === null || v === undefined ? fallback : String(v));
/** Dart `(data['x'] ?? 0).toDouble()`. */
const dbl = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);
/** Dart `data['x'] ?? 0` for an int field. */
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const maps = (v: unknown): Data[] => (Array.isArray(v) ? v.filter(isRecord) : []);

// ── Teacher audit ────────────────────────────────────────────────────────────

export const AUDIT_STATUSES = [
  "pending",
  "coachReview",
  "coachSubmitted",
  "ceoReview",
  "ceoApproved",
  "founderReview",
  "completed",
  "disputed",
] as const;
export type AuditStatus = (typeof AUDIT_STATUSES)[number];

/** AuditStatus.values.firstWhere(name, orElse: pending). */
export const auditStatusOf = (raw: unknown): AuditStatus =>
  (AUDIT_STATUSES as readonly string[]).includes(raw as string) ? (raw as AuditStatus) : "pending";

export type ReviewEntry = { reviewerId: string; reviewerName: string; notes: string; status: string; reviewedAt: Date | null };

export type TeacherDispute = {
  field: string;
  reason: string;
  suggestedValue: string;
  status: string;
  adminResponse: string;
  disputedAt: Date | null;
};

export type TeacherAudit = AuditPayInput & {
  id: string;
  teacherId: string;
  teacherEmail: string;
  teacherName: string;
  yearMonth: string;
  hoursTaughtBySubject: Array<[string, number]>;
  totalHoursTaught: number;
  totalScheduledHours: number;
  totalWorkedHours: number;
  totalFormHours: number;
  totalClassesScheduled: number;
  totalClassesCompleted: number;
  totalClassesMissed: number;
  totalClassesCancelled: number;
  excusedAbsences: number;
  readinessFormsRequired: number;
  readinessFormsSubmitted: number;
  overallScore: number;
  /** Whether the stored doc has overallScore (Firestore orderBy drops docs without it). */
  hasOverallScore: boolean;
  performanceTier: string;
  status: AuditStatus;
  reviewChain: {
    coachReview: ReviewEntry | null;
    ceoReview: ReviewEntry | null;
    founderReview: ReviewEntry | null;
    teacherDispute: TeacherDispute | null;
  } | null;
  detailedFormsNoSchedule: Data[];
  teacherAcknowledgedAt: Date | null;
  discussionChatId: string | null;
  lastUpdated: Date | null;
  /** When hours and pay were last calculated (reviews and chat also move lastUpdated). */
  metricsComputedAt: Date | null;
  changeLog: Data[];
};

/** teacherUidFromStoredAudit: userId → oderId → doc id before the last '_'. */
export function teacherUidFromStoredAudit(data: Data, docId: string): string {
  for (const key of ["userId", "oderId"]) {
    const v = data[key];
    if (v !== null && v !== undefined) {
      const s = String(v).trim();
      if (s) return s;
    }
  }
  const i = docId.lastIndexOf("_");
  return i > 0 ? docId.slice(0, i) : docId;
}

function parseReviewEntry(v: unknown): ReviewEntry | null {
  if (!isRecord(v)) return null;
  return {
    reviewerId: str(v.reviewerId),
    reviewerName: str(v.reviewerName),
    notes: str(v.notes),
    status: str(v.status),
    reviewedAt: timestampToDate(v.reviewedAt),
  };
}

export function parseTeacherAudit(data: Data, docId: string): TeacherAudit {
  const hours = isRecord(data.hoursTaughtBySubject) ? data.hoursTaughtBySubject : {};
  const rc = isRecord(data.reviewChain) ? data.reviewChain : null;
  const dispute = rc && isRecord(rc.teacherDispute) ? rc.teacherDispute : null;
  return {
    id: docId,
    teacherId: teacherUidFromStoredAudit(data, docId),
    teacherEmail: str(data.teacherEmail),
    teacherName: str(data.teacherName),
    yearMonth: str(data.yearMonth),
    hoursTaughtBySubject: Object.entries(hours).map(([k, v]) => [k, dbl(v)]),
    totalHoursTaught: dbl(data.totalHoursTaught),
    totalScheduledHours: dbl(data.totalScheduledHours),
    totalWorkedHours: dbl(data.totalWorkedHours),
    totalFormHours: dbl(data.totalFormHours),
    totalClassesScheduled: int(data.totalClassesScheduled),
    totalClassesCompleted: int(data.totalClassesCompleted),
    totalClassesMissed: int(data.totalClassesMissed),
    totalClassesCancelled: int(data.totalClassesCancelled),
    excusedAbsences: int(data.excusedAbsences),
    readinessFormsRequired: int(data.readinessFormsRequired),
    readinessFormsSubmitted: int(data.readinessFormsSubmitted),
    overallScore: dbl(data.overallScore),
    hasOverallScore: typeof data.overallScore === "number",
    performanceTier: str(data.performanceTier, "needsImprovement"),
    status: auditStatusOf(data.status),
    reviewChain: rc
      ? {
          coachReview: parseReviewEntry(rc.coachReview),
          ceoReview: parseReviewEntry(rc.ceoReview),
          founderReview: parseReviewEntry(rc.founderReview),
          teacherDispute: dispute
            ? {
                field: str(dispute.field),
                reason: str(dispute.reason),
                suggestedValue: str(dispute.suggestedValue),
                status: str(dispute.status, "pending"),
                adminResponse: str(dispute.adminResponse),
                disputedAt: timestampToDate(dispute.disputedAt),
              }
            : null,
        }
      : null,
    detailedShifts: maps(data.detailedShifts),
    detailedTimesheets: maps(data.detailedTimesheets),
    detailedForms: maps(data.detailedForms),
    detailedFormsNoSchedule: maps(data.detailedFormsNoSchedule),
    paymentSummary: isRecord(data.paymentSummary) ? parsePaymentSummary(data.paymentSummary) : null,
    teacherAcknowledgedAt: timestampToDate(data.teacherAcknowledgedAt),
    discussionChatId: data.discussionChatId === null || data.discussionChatId === undefined ? null : String(data.discussionChatId),
    lastUpdated: timestampToDate(data.lastUpdated),
    metricsComputedAt: timestampToDate(data.metricsComputedAt),
    changeLog: maps(data.changeLog),
  };
}

/** TeacherAuditFull.formNeedsMakeupAdminDecision. */
export function formNeedsMakeupAdminDecision(form: Data): boolean {
  const kind = form.acceptanceKind === null || form.acceptanceKind === undefined ? null : String(form.acceptanceKind);
  if (kind !== "missed_shift_linked" && kind !== "no_timesheet_makeup") return false;
  const raw = form.makeupApprovalStatus;
  const m = raw === null || raw === undefined ? "" : String(raw).trim().toLowerCase();
  return m !== "rejected" && m !== "approved";
}

/** TeacherAuditFull.pendingMakeupAdminDecisionsCount. */
export function pendingMakeupAdminDecisionsCount(audit: Pick<TeacherAudit, "yearMonth" | "detailedForms" | "detailedFormsNoSchedule">): number {
  if (isYearMonthAfterStrictPolicy(audit.yearMonth)) return 0;
  return audit.detailedForms.filter(formNeedsMakeupAdminDecision).length + audit.detailedFormsNoSchedule.filter(formNeedsMakeupAdminDecision).length;
}

// ── List: queries, period, header, filters ───────────────────────────────────

/** Firestore `where yearMonth == ym orderBy overallScore desc`: docs without the field drop out; ties by doc id. */
export function orderMonthAudits(audits: readonly TeacherAudit[]): TeacherAudit[] {
  return audits
    .filter((a) => a.hasOverallScore)
    .slice()
    .sort((a, b) => b.overallScore - a.overallScore || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** getAuditsForYearMonths for 2+ months: merged, month desc then score desc. */
export function mergeMonthAudits(perMonth: readonly (readonly TeacherAudit[])[]): TeacherAudit[] {
  const merged = perMonth.flatMap((list) => [...list]);
  return merged
    .map((a, i) => ({ a, i }))
    .sort((x, y) => (y.a.yearMonth < x.a.yearMonth ? -1 : y.a.yearMonth > x.a.yearMonth ? 1 : 0) || y.a.overallScore - x.a.overallScore || x.i - y.i)
    .map((x) => x.a);
}

/** Distinct non-empty yearMonths, newest first (getAvailableYearMonths). */
export function availableYearMonths(values: readonly unknown[]): string[] {
  const set = new Set<string>();
  for (const v of values) if (typeof v === "string" && v) set.add(v);
  return [...set].sort((a, b) => (a < b ? 1 : a > b ? -1 : 0));
}

export const ymOf = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;

export function addMonthsYm(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  return ymOf(new Date(y, m - 1 + delta, 1));
}

/** The last 24 months, newest first (period dialog). */
export function periodMonths(now: Date): string[] {
  return Array.from({ length: 24 }, (_, i) => ymOf(new Date(now.getFullYear(), now.getMonth() - i, 1)));
}

export type PeriodMode = "one_month" | "two_months" | "custom" | "all_time";

/** Months loaded for a two-month or custom range: inclusive, ascending, either order of ends. */
export function monthsBetween(startYm: string, endYm: string): string[] {
  const [a, b] = endYm < startYm ? [endYm, startYm] : [startYm, endYm];
  const out: string[] = [];
  for (let ym = a; ym <= b; ym = addMonthsYm(ym, 1)) out.push(ym);
  return out;
}

const MONTHS_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MONTHS_LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** DateFormat('MMM yyyy') of yyyy-MM-01. */
export function monthShortLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS_SHORT[m - 1]} ${y}`;
}
/** DateFormat('MMMM yyyy'). */
export function monthLongLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS_LONG[m - 1]} ${y}`;
}
/** DateFormat('MMM d, yyyy') of yyyy-MM-01. */
export function auditDateLabel(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  if (!y || !m) return ym;
  return `${MONTHS_SHORT[m - 1]} 1, ${y}`;
}
/** DateFormat('MMM d'). */
export const monthDayLabel = (d: Date): string => `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}`;
/** DateFormat('MMM d, yyyy HH:mm'). */
export const dateTimeLabel = (d: Date): string =>
  `${MONTHS_SHORT[d.getMonth()]} ${d.getDate()}, ${d.getFullYear()} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

/** _periodLabel. `allTime` is the translated "All time". */
export function periodLabel(mode: PeriodMode, startYm: string, endYm: string, allTime: string): string {
  if (mode === "all_time") return allTime;
  if (mode === "one_month") return monthShortLabel(startYm);
  const start = monthShortLabel(startYm);
  const end = monthShortLabel(endYm);
  return start === end ? start : `${start} – ${end}`;
}

export type HeaderStats = { teachers: number; avgScore: number; totalPayment: number; pending: number };

/** _buildHeader: over every loaded audit (not the filtered list). */
export function headerStats(audits: readonly TeacherAudit[]): HeaderStats {
  const total = audits.length;
  const avgScore = total === 0 ? 0 : audits.reduce((s, a) => s + a.overallScore, 0) / total;
  let totalPayment = 0;
  for (const a of audits) {
    const ps = a.paymentSummary;
    if (!ps) continue;
    const payment = ps.totalNetPayment > 0 ? ps.totalNetPayment : ps.totalGrossPayment;
    if (payment > 0) totalPayment += payment;
  }
  const pending = audits.filter((a) => a.status === "pending" || a.status === "coachSubmitted").length;
  return { teachers: total, avgScore, totalPayment, pending };
}

export const totalPaymentLabel = (v: number): string => (v > 0 ? `$${fixed(v)}` : "$0.00");

export type SortColumn = "name" | "score" | "date";
export type AuditFilters = {
  teacherId: string | null;
  status: string;
  tier: string;
  search: string;
  sortColumn: SortColumn | null;
  sortAscending: boolean;
};

/** Dart String.compareTo: UTF-16 code unit order. */
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** _filteredAudits. `teacherSearchData` is users docs by uid (OptimizedTeacherLoader). */
export function filterAudits(audits: readonly TeacherAudit[], f: AuditFilters, teacherSearchData: Record<string, Data> = {}): TeacherAudit[] {
  const out = audits.filter((a) => {
    if (f.teacherId !== null && a.teacherId !== f.teacherId) return false;
    if (f.status !== "all" && a.status !== f.status) return false;
    if (f.tier !== "all" && a.performanceTier !== f.tier) return false;
    if (f.search) {
      const person: Data = { ...(teacherSearchData[a.teacherId] ?? {}), name: a.teacherName, email: a.teacherEmail, userId: a.teacherId };
      if (!appSearchMatches(f.search, searchFieldsOfMap(person, a.id))) return false;
    }
    return true;
  });
  if (f.sortColumn) {
    const dir = f.sortAscending ? 1 : -1;
    const col = f.sortColumn;
    // Dart's sort is not stable; equal keys keep load order here.
    return out
      .map((a, i) => ({ a, i }))
      .sort((x, y) => {
        let c = 0;
        if (col === "name") c = cmpStr(x.a.teacherName, y.a.teacherName);
        else if (col === "score") c = x.a.overallScore - y.a.overallScore;
        else c = cmpStr(x.a.yearMonth, y.a.yearMonth);
        return dir * Math.sign(c) || x.i - y.i;
      })
      .map((x) => x.a);
  }
  return out;
}

export const PAGE_SIZE = 10;
export const pageCount = (n: number): number => Math.ceil(n / PAGE_SIZE);
export function pageOf<T>(items: readonly T[], page: number): T[] {
  const start = Math.min(page * PAGE_SIZE, items.length);
  return items.slice(start, Math.min(start + PAGE_SIZE, items.length));
}

/** Department column: first hoursTaughtBySubject key, else N/A. */
export const auditDepartment = (a: Pick<TeacherAudit, "hoursTaughtBySubject">): string => a.hoursTaughtBySubject[0]?.[0] ?? "N/A";

/** Status badge of the table (_buildStatusBadge). */
export function statusBadge(status: AuditStatus): { label: string; color: string } {
  switch (status) {
    case "pending":
      return { label: "Pending Review", color: "#F59E0B" };
    case "completed":
      return { label: "Approved", color: "#10B981" };
    case "disputed":
      return { label: "Disputed", color: "#EF4444" };
    case "coachSubmitted":
      return { label: "Submitted", color: "#3B82F6" };
    default:
      return { label: status, color: "#6B7280" };
  }
}

// ── Exports ──────────────────────────────────────────────────────────────────

export const TEACHER_CSV_HEADER =
  "Teacher Name,Email,Department,Audit Date,Score,Status,Total Hours,Total Classes,Payout,Coach Review,CEO Review,Founder Review";

const escapeTeacherCsv = (v: string): string => (v.includes(",") || v.includes('"') || v.includes("\n") ? `"${v.replaceAll('"', '""')}"` : v);

/** OptimizedCSVExporter.generateCSV (no trailing newline). */
export function teacherAuditsCsv(audits: readonly TeacherAudit[]): string {
  const rows = [TEACHER_CSV_HEADER];
  for (const a of audits) {
    const net = a.paymentSummary ? fixed(a.paymentSummary.totalNetPayment) : "0.00";
    rows.push(
      [
        escapeTeacherCsv(a.teacherName),
        escapeTeacherCsv(a.teacherEmail),
        escapeTeacherCsv(auditDepartment(a)),
        auditDateLabel(a.yearMonth),
        fixed(a.overallScore, 1),
        a.status,
        fixed(a.totalHoursTaught, 1),
        String(a.totalClassesCompleted),
        `$${net}`,
        escapeTeacherCsv(a.reviewChain?.coachReview?.notes ?? ""),
        escapeTeacherCsv(a.reviewChain?.ceoReview?.notes ?? ""),
        escapeTeacherCsv(a.reviewChain?.founderReview?.notes ?? ""),
      ].join(","),
    );
  }
  return rows.join("\n");
}

// ── Leader (admin) audits ────────────────────────────────────────────────────

export type AdminAudit = {
  id: string;
  adminId: string;
  adminName: string;
  adminEmail: string;
  yearMonth: string;
  /** Insertion-ordered [id, count]. */
  formsBreakdown: Array<[string, number]>;
  formsSubmitted: number;
  totalTasksAssigned: number;
  tasksCompleted: number;
  tasksOverdue: number;
  tasksAcknowledged: number;
  tasksCreatedByAdmin: number;
  avgTaskCompletionDays: number;
  formComplianceScore: number;
  taskEfficiencyScore: number;
  overallScore: number;
  subTasksRatio: number;
  ceoNotes: string;
  ceoBonusMonthlyUsd: number;
  ceoPaycutMonthlyUsd: number;
  ceoAdjustmentRationale: string;
  leadershipHours: number;
  leadershipHoursPayUsd: number;
  leaderBasePayUsd: number;
  leaderPayStatus: string;
  leaderNetPayUsd: number;
  leaderPayApprovedByName: string;
  leaderPayApprovedAt: Date | null;
};

const numInt = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? Math.trunc(v) : 0);
const textOf = (v: unknown): string => (v === null || v === undefined ? "" : String(v));

function stringIntEntries(raw: unknown): Array<[string, number]> {
  if (!isRecord(raw)) return [];
  const out: Array<[string, number]> = [];
  for (const [k, v] of Object.entries(raw)) if (typeof v === "number") out.push([k, Math.trunc(v)]);
  return out;
}

/** AdminAudit.fromMap. */
export function parseAdminAudit(data: Data, docId: string): AdminAudit {
  return {
    id: docId,
    adminId: str(data.adminId),
    adminName: str(data.adminName),
    adminEmail: str(data.adminEmail),
    yearMonth: str(data.yearMonth),
    formsBreakdown: stringIntEntries(data.formsBreakdown),
    formsSubmitted: numInt(data.formsSubmitted),
    totalTasksAssigned: numInt(data.totalTasksAssigned),
    tasksCompleted: numInt(data.tasksCompleted),
    tasksOverdue: numInt(data.tasksOverdue),
    tasksAcknowledged: numInt(data.tasksAcknowledged),
    tasksCreatedByAdmin: numInt(data.tasksCreatedByAdmin),
    avgTaskCompletionDays: dbl(data.avgTaskCompletionDays),
    formComplianceScore: numInt(data.formComplianceScore),
    taskEfficiencyScore: numInt(data.taskEfficiencyScore),
    overallScore: numInt(data.overallScore),
    subTasksRatio: numInt(data.subTasksRatio),
    ceoNotes: textOf(data.ceoNotes),
    ceoBonusMonthlyUsd: dbl(data.ceoBonusMonthlyUsd),
    ceoPaycutMonthlyUsd: dbl(data.ceoPaycutMonthlyUsd),
    ceoAdjustmentRationale: textOf(data.ceoAdjustmentRationale),
    leadershipHours: dbl(data.leadershipHours),
    leadershipHoursPayUsd: dbl(data.leadershipHoursPayUsd),
    leaderBasePayUsd: dbl(data.leaderBasePayUsd),
    leaderPayStatus: textOf(data.leaderPayStatus),
    leaderNetPayUsd: dbl(data.leaderNetPayUsd),
    leaderPayApprovedByName: textOf(data.leaderPayApprovedByName),
    leaderPayApprovedAt: timestampToDate(data.leaderPayApprovedAt),
  };
}

export const leaderPayApproved = (a: Pick<AdminAudit, "leaderPayStatus">): boolean => a.leaderPayStatus === "approved";

/** AdminAudit.leaderFinalPayUsd: pay + bonus − pay cut, never below zero. */
export function leaderFinalPayUsd(a: Pick<AdminAudit, "leaderBasePayUsd" | "ceoBonusMonthlyUsd" | "ceoPaycutMonthlyUsd">): number {
  const v = a.leaderBasePayUsd + a.ceoBonusMonthlyUsd - a.ceoPaycutMonthlyUsd;
  return v < 0 ? 0 : v;
}

/** The "Final pay" line: the locked amount once approved, else the live preview from the typed fields. */
export function leaderFinalPayPreview(audit: AdminAudit, typed: { basePay: string; bonus: string; paycut: string }): number {
  if (leaderPayApproved(audit)) return audit.leaderNetPayUsd;
  const v = (parseUsdAmount(typed.basePay) ?? 0) + (parseUsdAmount(typed.bonus) ?? 0) - (parseUsdAmount(typed.paycut) ?? 0);
  return v < 0 ? 0 : v;
}

/** _syncAdminCeoFieldsFromAudit: amounts show 2 decimals, blank when 0. */
export const amountFieldText = (v: number): string => (v > 0 ? fixed(v) : "");

export type CeoFieldsInput = { ceoNotes: string; basePay: string; bonus: string; paycut: string; rationale: string };
export type CeoFieldsWrite = {
  ceoNotes: string;
  ceoBonusMonthlyUsd: number;
  ceoPaycutMonthlyUsd: number;
  ceoAdjustmentRationale: string;
  leaderBasePayUsd: number;
};

/** saveNotes: the merge payload of AdminAuditService.updateCeoWrittenFields, or null when an amount does not read. */
export function ceoFieldsWrite(input: CeoFieldsInput): CeoFieldsWrite | null {
  const basePay = parseUsdAmount(input.basePay);
  const bonus = parseUsdAmount(input.bonus);
  const paycut = parseUsdAmount(input.paycut);
  if (basePay === null || bonus === null || paycut === null) return null;
  return {
    ceoNotes: input.ceoNotes,
    ceoBonusMonthlyUsd: bonus,
    ceoPaycutMonthlyUsd: paycut,
    ceoAdjustmentRationale: input.rationale,
    leaderBasePayUsd: basePay,
  };
}

export type ApproveCheck = "ok" | "invalidAmount" | "needsPay";
/** setLeaderPayApproved(true) guards before saving. */
export function approveCheck(basePayText: string): ApproveCheck {
  const v = parseUsdAmount(basePayText);
  if (v === null) return "invalidAmount";
  if (v <= 0) return "needsPay";
  return "ok";
}

/** Leader dropdown order: name, case-insensitive (Dart compareTo on lowercase). */
export const sortedLeaders = (audits: readonly AdminAudit[]): AdminAudit[] =>
  audits
    .map((a, i) => ({ a, i }))
    .sort((x, y) => cmpStr(x.a.adminName.toLowerCase(), y.a.adminName.toLowerCase()) || x.i - y.i)
    .map((x) => x.a);

/** AdminAuditService._displayNameFromUser. */
export function adminDisplayName(user: Data, adminId: string): string {
  const first = textOf(user.first_name).trim();
  const last = textOf(user.last_name).trim();
  const combined = `${first} ${last}`.trim();
  if (combined) return combined;
  const name = textOf(user.name).trim();
  if (name) return name;
  const displayName = textOf(user.displayName).trim();
  if (displayName) return displayName;
  const email = textOf(user.email).trim();
  if (email) {
    const at = email.indexOf("@");
    return at > 0 ? email.slice(0, at) : email;
  }
  return adminId;
}

/** loadAdminAudits: ids whose stored name is blank or equals the id. */
export const unresolvedAdminIds = (audits: readonly AdminAudit[]): string[] => [
  ...new Set(audits.filter((a) => a.adminId && (!a.adminName.trim() || a.adminName.trim() === a.adminId)).map((a) => a.adminId)),
];

export function withResolvedNames(audits: readonly AdminAudit[], users: Record<string, Data>): AdminAudit[] {
  return audits.map((a) => {
    const u = users[a.adminId];
    if (!u) return a;
    return {
      ...a,
      adminName: adminDisplayName(u, a.adminId),
      adminEmail: a.adminEmail.trim() ? a.adminEmail : textOf(u.email),
    };
  });
}

/** Form breakdown tab: by count desc (Dart sort, not stable: ties keep stored order here), top 40. */
export const formBreakdownRows = (a: Pick<AdminAudit, "formsBreakdown">): Array<[string, number]> =>
  a.formsBreakdown
    .map((e, i) => ({ e, i }))
    .sort((x, y) => y.e[1] - x.e[1] || x.i - y.i)
    .map((x) => x.e);

const adminCsvCell = (raw: string): string => {
  const s = raw.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  return s.includes(",") || s.includes('"') || s.includes("\n") ? `"${s.replaceAll('"', '""')}"` : s;
};

export const ADMIN_CSV_HEADERS = [
  "admin_name",
  "admin_email",
  "year_month",
  "overall_score_pct",
  "form_compliance_pct",
  "task_efficiency_pct",
  "forms_submitted",
  "tasks_completed",
  "tasks_assigned_total",
  "tasks_overdue",
  "tasks_acknowledged",
  "tasks_created_by_admin",
  "avg_completion_days",
  "sub_tasks_ratio_pct",
  "forms_breakdown",
  "ceo_notes",
];

/** AdminAuditCsvExport.build (each line ends with \n, like StringBuffer.writeln). */
export function adminAuditsCsv(audits: readonly AdminAudit[]): string {
  let out = `${ADMIN_CSV_HEADERS.map(adminCsvCell).join(",")}\n`;
  for (const a of audits) {
    const row = [
      a.adminName,
      a.adminEmail,
      a.yearMonth,
      String(a.overallScore),
      String(a.formComplianceScore),
      String(a.taskEfficiencyScore),
      String(a.formsSubmitted),
      String(a.tasksCompleted),
      String(a.totalTasksAssigned),
      String(a.tasksOverdue),
      String(a.tasksAcknowledged),
      String(a.tasksCreatedByAdmin),
      a.avgTaskCompletionDays > 0 ? fixed(a.avgTaskCompletionDays) : "",
      String(a.subTasksRatio),
      a.formsBreakdown.map(([k, v]) => `${k}:${v}`).join("|"),
      a.ceoNotes.replaceAll("\n", " ").trim(),
    ];
    out += `${row.map(adminCsvCell).join(",")}\n`;
  }
  return out;
}

// ── parseUsdAmount (usd_amount.dart) ─────────────────────────────────────────

const count = (s: string, ch: string): number => s.split(ch).length - 1;

/**
 * 0 for blank, the amount rounded to cents, or null when the text is not one
 * clear non-negative amount. Same rules as parseUsdAmount in Dart.
 */
export function parseUsdAmount(raw: string | null | undefined): number | null {
  const text = (raw ?? "").trim();
  if (!text) return 0;
  let s = text.replace(/[\s  '’]/g, "");
  s = s.replace(/(usd|us\$|dollars?|\$)/gi, "");
  if (!s) return null;
  if (!/^[0-9.,]+$/.test(s)) return null;
  if (!/[0-9]/.test(s)) return null;

  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  let normalized: string;
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalIsDot = lastDot > lastComma;
    const thousands = decimalIsDot ? "," : ".";
    const decimal = decimalIsDot ? "." : ",";
    normalized = s.replaceAll(thousands, "");
    if (count(normalized, decimal) > 1) return null;
    normalized = normalized.replaceAll(decimal, ".");
  } else if (lastComma >= 0) {
    const n = count(s, ",");
    const after = s.length - lastComma - 1;
    if (n > 1) {
      if (!/^\d{1,3}(,\d{3})+$/.test(s)) return null;
      normalized = s.replaceAll(",", "");
    } else if (after === 3 && lastComma > 0) {
      normalized = s.replaceAll(",", "");
    } else {
      normalized = s.replaceAll(",", ".");
    }
  } else if (lastDot >= 0) {
    if (count(s, ".") > 1) {
      if (!/^\d{1,3}(\.\d{3})+$/.test(s)) return null;
      normalized = s.replaceAll(".", "");
    } else {
      normalized = s;
    }
  } else {
    normalized = s;
  }
  // Dart double.tryParse accepts "5." and ".5" like Number(); "." alone fails both.
  if (normalized === "." || normalized === "") return null;
  const value = Number(normalized);
  if (!Number.isFinite(value) || value < 0) return null;
  // Dart (v*100).roundToDouble(): half away from zero.
  return Math.round(value * 100) / 100;
}

// ── Penalty reasons + audit message (EN/FR) ──────────────────────────────────

export type Lang = "en" | "fr";

const PENALTY_CODES = ["late_clock_in", "missed_class", "late_class_report", "left_class_early", "no_camera_or_setup", "conduct", "other"] as const;
const PENALTY_LABELS: Record<Lang, Record<string, string>> = {
  en: {
    late_clock_in: "Late clock-in",
    missed_class: "Missed a class without notice",
    late_class_report: "Late class report",
    left_class_early: "Left class early",
    no_camera_or_setup: "Camera/setup not as required",
    conduct: "Conduct",
    other: "Other",
  },
  fr: {
    late_clock_in: "Retard au pointage",
    missed_class: "Cours manqué sans préavis",
    late_class_report: "Rapport de cours en retard",
    left_class_early: "Cours quitté trop tôt",
    no_camera_or_setup: "Caméra ou installation non conforme",
    conduct: "Comportement",
    other: "Autre",
  },
};

const validPenaltyCode = (code: string | null | undefined): code is string => !!code && (PENALTY_CODES as readonly string[]).includes(code);

/** PenaltyReasonValue.fromStored. */
export function penaltyValueFromStored(code: string | null | undefined, note: string | null | undefined, legacyReason?: string | null): { code: string; note: string } {
  if (validPenaltyCode(code)) return { code, note: (note ?? "").trim() };
  const text = (note ?? legacyReason ?? "").trim();
  return { code: "other", note: text === "—" ? "" : text };
}

/** PenaltyReasons.display: "Label" or "Label: note". */
export function penaltyDisplay(lang: Lang, code: string | null | undefined, note: string | null | undefined): string {
  const label = PENALTY_LABELS[lang][validPenaltyCode(code) ? code : "other"];
  const n = (note ?? "").trim();
  return n ? `${label}: ${n}` : label;
}

const MSG: Record<Lang, Record<string, string>> = {
  en: {
    title: "Monthly audit update",
    readyInMyReport: "Your audit is ready to review in My Report.",
    passedCeoReview: "Your audit passed CEO review.",
    finalized: "Your audit is finalized. View it in My Report.",
    adminButton: "Open chat with teacher",
    teacher: "Teacher",
    paymentSummary: "Payment summary",
    hoursSection: "Hours",
    workedHours: "Worked hours (timesheets)",
    formHours: "Form hours",
    totalHours: "Total hours",
    rateBreakdown: "Hourly rate breakdown",
    gross: "Gross amount",
    na: "N/A",
    adjustments: "Adjustments",
    advance: "Advance payment deduction",
    final: "Final amount",
    reviewReply: "Please review and reply here if you need clarifications or corrections.",
    payFromTimesheets: "Pay from timesheets",
    payFromForms: "Pay from forms",
    autoPenalties: "Auto penalties",
    autoBonuses: "Auto bonuses",
    adminAdjustment: "Admin adjustment",
    coachLines: "Coach lines",
    impact: "Total adjustments impact",
  },
  fr: {
    title: "Mise à jour de l'audit mensuel",
    readyInMyReport: "Votre audit est prêt à être consulté dans Mon rapport.",
    passedCeoReview: "Votre audit a passé la revue CEO.",
    finalized: "Votre audit est finalisé. Consultez-le dans Mon rapport.",
    adminButton: "Chat avec l'enseignant",
    teacher: "Enseignant",
    paymentSummary: "Résumé du paiement",
    hoursSection: "Heures",
    workedHours: "Heures travaillées (feuilles de temps)",
    formHours: "Heures des formulaires",
    totalHours: "Heures totales",
    rateBreakdown: "Détail du taux horaire",
    gross: "Montant brut",
    na: "N/A",
    adjustments: "Ajustements",
    advance: "Déduction d'avance",
    final: "Montant final",
    reviewReply: "Veuillez vérifier et répondre ici si vous avez besoin de clarifications ou de corrections.",
    payFromTimesheets: "Paiement depuis les feuilles de temps",
    payFromForms: "Paiement depuis les formulaires",
    autoPenalties: "Pénalités automatiques",
    autoBonuses: "Bonus automatiques",
    adminAdjustment: "Ajustement admin",
    coachLines: "Lignes coach",
    impact: "Impact total des ajustements",
  },
};

/** AuditMessageComposer.notificationBody. */
export function auditNotificationBody(lang: Lang, yearMonth: string, status: AuditStatus): string | null {
  const m = MSG[lang];
  const body = status === "coachSubmitted" ? m.readyInMyReport : status === "ceoApproved" ? m.passedCeoReview : status === "completed" ? m.finalized : null;
  if (body === null) return null;
  return `${m.title} - ${yearMonth}\n${body}`;
}

const signedMoney = (v: number): string => `${v >= 0 ? "+" : "-"}$${fixed(Math.abs(v))}`;

function rateBreakdown(totals: ActivityTotals, totalHours: number, na: string): string {
  const buckets = totals.rateHoursByRate;
  if (buckets.length === 0) return na;
  if (buckets.length === 1) return `${fixed(totalHours)}h x $${fixed(buckets[0][0])}/hr`;
  return buckets.map(([rate, hours]) => `${fixed(hours)}h x $${fixed(rate)}/hr`).join(" + ");
}

function formPenaltyValue(ps: PaymentSummary): { code: string; note: string } | null {
  return (ps.formPenaltyTotal ?? 0) > 0 || ps.formPenaltyReason !== null ? penaltyValueFromStored(ps.formPenaltyReason, ps.formPenaltyNote) : null;
}
function adjustmentDeductionValue(ps: PaymentSummary): { code: string; note: string } | null {
  return ps.adminAdjustment < 0 ? penaltyValueFromStored(ps.adjustmentPenaltyReason, ps.adjustmentPenaltyNote, ps.adjustmentReason) : null;
}
const reasonSuffix = (lang: Lang, v: { code: string; note: string } | null): string => (v === null ? "" : ` (${penaltyDisplay(lang, v.code, v.note)})`);

/** AuditMessageComposer.compose for chatDraft / shareLink (the detailed body). */
export function auditDetailedMessage(audit: TeacherAudit, lang: Lang): string {
  const m = MSG[lang];
  const ps = audit.paymentSummary;
  const totals = computeTotalsFromRows(buildClassLogRows(audit));
  const timesheetHours = totals.totalWorkedFromTs;
  const formHours = totals.totalFormHours;
  const totalHours = timesheetHours + formHours;
  const lines = [
    `${m.adminButton} - ${audit.yearMonth}`,
    "",
    `${m.teacher}: ${audit.teacherName}`,
    "",
    `${m.paymentSummary}:`,
    `1) ${m.hoursSection}:`,
    `- ${m.workedHours}: ${fixed(timesheetHours)}h`,
    `- ${m.formHours}: ${fixed(formHours)}h`,
    `- ${m.totalHours}: ${fixed(totalHours)}h`,
    `2) ${m.rateBreakdown}:`,
    `- ${rateBreakdown(totals, totalHours, m.na)}`,
  ];
  if (!ps) {
    lines.push(`3) ${m.gross}: ${m.na}`, `4) ${m.adjustments}: ${m.na}`, `5) ${m.advance}: ${m.na}`, `6) ${m.final}: ${m.na}`, "", m.reviewReply);
    return lines.join("\n");
  }
  const coachDelta = coachLinesDelta(ps.coachAdjustmentLines);
  const impact = ps.totalBonuses - ps.totalPenalties + ps.adminAdjustment + coachDelta;
  const advance = totalAdvanceDeduction(ps);
  const finalAmount = totals.grossBySource - ps.totalPenalties + ps.totalBonuses + ps.adminAdjustment + coachDelta - advance;
  lines.push(
    `3) ${m.gross}: $${fixed(totals.grossBySource)}`,
    `- ${m.payFromTimesheets}: $${fixed(totals.payFromTs)}`,
    `- ${m.payFromForms}: $${fixed(totals.payFromForm)}`,
    `4) ${m.adjustments}:`,
    `- ${m.autoPenalties}: -$${fixed(ps.totalPenalties)}${reasonSuffix(lang, formPenaltyValue(ps))}`,
    `- ${m.autoBonuses}: +$${fixed(ps.totalBonuses)}`,
    `- ${m.adminAdjustment}: ${signedMoney(ps.adminAdjustment)}${reasonSuffix(lang, adjustmentDeductionValue(ps))}`,
  );
  if (ps.coachAdjustmentLines.length > 0) {
    lines.push(`- ${m.coachLines}:`);
    for (const line of ps.coachAdjustmentLines) {
      const amount = line.type === "bonus" ? line.amount : -line.amount;
      let reason = line.reason;
      if (line.type !== "bonus") {
        const v = penaltyValueFromStored(line.penaltyReason, line.penaltyNote, line.reason);
        reason = penaltyDisplay(lang, v.code, v.note);
      }
      lines.push(`  - ${signedMoney(amount)} (${reason})`);
    }
  }
  lines.push(`- ${m.impact}: ${signedMoney(impact)}`, `5) ${m.advance}: -$${fixed(advance)}`, `6) ${m.final}: $${fixed(finalAmount)}`, "", m.reviewReply);
  return lines.join("\n");
}

/** Dart AuditMonth.isOver: an audit closes once the next month starts in New York. */
export function auditMonthIsOver(yearMonth: string, now: Date = new Date()): boolean {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) return true;
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit" }).formatToParts(now);
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return `${part("year")}-${part("month")}` > yearMonth;
}

/** Dart AuditMonth.closesAt: the first moment after the month, in New York. Null for an unreadable month. */
export function auditMonthClosesAt(yearMonth: string): Date | null {
  if (!/^\d{4}-\d{2}$/.test(yearMonth)) return null;
  const [year, month] = yearMonth.split("-").map(Number);
  // Midnight on the 1st read as UTC, then moved by New York's offset at that
  // moment. The clocks change at 2 a.m., never between the evening before and
  // midnight, so the offset read here is the one in force at midnight.
  const guess = Date.UTC(year, month, 1);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: "America/New_York",
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(new Date(guess));
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const localAsUtc = Date.UTC(part("year"), part("month") - 1, part("day"), part("hour"), part("minute"), part("second"));
  return new Date(guess - (localAsUtc - guess));
}

/** Statuses Finance pays from (functions/utils/finance_math.js). They are worked out again at approval. */
const APPROVED_STATUSES: readonly AuditStatus[] = ["ceoApproved", "completed"];

/**
 * Audits whose hours were last worked out before their month ended, so the
 * month's last classes are not in them yet. A teacher was short a whole day's
 * classes this way: the audit was generated on the last morning of the month
 * and nothing worked it out again.
 *
 * Only the calculation time counts. `lastUpdated` also moves when somebody
 * reviews the audit or writes in its chat, so an audit touched in the new
 * month would look current while its hours were still the old ones. An audit
 * that does not record when it was calculated is treated as behind: working
 * it out again costs nothing and records the time.
 */
export function auditsBehindTheirMonth(audits: readonly TeacherAudit[], now: Date = new Date()): TeacherAudit[] {
  return audits.filter((a) => {
    if (APPROVED_STATUSES.includes(a.status)) return false;
    const closes = auditMonthClosesAt(a.yearMonth);
    if (!closes || now.getTime() < closes.getTime()) return false;
    return a.metricsComputedAt === null || a.metricsComputedAt.getTime() < closes.getTime();
  });
}

export type UnauditedTeacher = { teacherId: string; name: string; hours: number };

/**
 * Teachers the pay check (functions/handlers/pay_integrity.js) found with
 * clocked hours in the month and no audit, who still have none. Without an
 * audit a teacher never reaches Finance, so nobody is asked to pay them.
 */
export function unauditedTeachers(report: unknown, yearMonth: string, auditedIds: ReadonlySet<string>): UnauditedTeacher[] {
  if (!isRecord(report) || !Array.isArray(report.months)) return [];
  const month = report.months.find((m) => isRecord(m) && m.yearMonth === yearMonth);
  if (!isRecord(month) || !Array.isArray(month.mismatches)) return [];
  const out: UnauditedTeacher[] = [];
  for (const row of month.mismatches) {
    if (!isRecord(row) || (row.audited !== null && row.audited !== undefined)) continue;
    const teacherId = str(row.uid).trim();
    const name = str(row.name).trim();
    if (!teacherId || auditedIds.has(teacherId) || name.endsWith("(deleted account)")) continue;
    out.push({ teacherId, name: name || teacherId, hours: dbl(row.clocked) });
  }
  return out.sort((a, b) => b.hours - a.hours);
}

/** First day of the month after it, as a plain calendar day. */
export function auditMonthOpeningDay(yearMonth: string): Date {
  const [year, month] = yearMonth.split("-").map(Number);
  return new Date(year, month, 1);
}
