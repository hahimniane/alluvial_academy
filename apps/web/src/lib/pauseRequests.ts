/**
 * Pause requests (`class_pause_requests`), shared by the teacher console and
 * the admin shifts page. A teacher asks to pause upcoming classes of their
 * own; an admin approves or declines. Both go through callables
 * (requestClassPause, reviewClassPauseRequest): no client writes the
 * collection, and approving pauses exactly the classes the request names.
 *
 * Pure helpers only; the Firestore and callable calls live in
 * pauseRequestsClient.ts.
 */
import { OFFER_WINDOW_DAYS, offerQuickPicks, seriesOfferDays, type OfferQuickPick, type SeriesShift } from "./shiftTrading.ts";

/** Same keys as the server's list. Labels are English source text for tr(). */
export const PAUSE_REASONS: ReadonlyArray<{ value: string; label: string }> = [
  { value: "illness", label: "Illness / Medical" },
  { value: "travel", label: "Travel" },
  { value: "power_internet", label: "Power or internet problem" },
  { value: "personal", label: "Personal / Family Emergency" },
  { value: "other", label: "Other" },
];

export function pauseReasonLabel(value: string): string {
  return PAUSE_REASONS.find((reason) => reason.value === value)?.label ?? "Other";
}

/** The most classes the server accepts in one request. */
export const PAUSE_REQUEST_MAX_CLASSES = 20;

export type PauseRequestStatus = "pending" | "approved" | "declined" | "withdrawn";

export type PauseRequestClass = {
  shiftId: string;
  title: string;
  start: Date | null;
  end: Date | null;
  studentNames: string[];
};

export type PauseRequest = {
  id: string;
  teacherId: string;
  teacherName: string;
  shiftIds: string[];
  classes: PauseRequestClass[];
  reasonCategory: string;
  notes: string;
  status: PauseRequestStatus;
  declineReason: string;
  reviewedByName: string;
  /** The classes the approval paused. */
  pausedShiftIds: string[];
  /** Classes the approval left alone because they had started or changed. */
  skippedShiftIds: string[];
  /** An admin put the paused classes back. */
  lifted: boolean;
  createdAt: Date | null;
};

const str = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const strings = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "") : []);
const record = (value: unknown): Record<string, unknown> => (value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {});

function dateOf(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const maybe = value as { toDate?: () => Date; seconds?: number };
  if (typeof maybe.toDate === "function") return maybe.toDate();
  if (typeof maybe.seconds === "number") return new Date(maybe.seconds * 1000);
  return null;
}

function statusOf(value: unknown): PauseRequestStatus {
  const status = str(value).toLowerCase();
  return status === "approved" || status === "declined" || status === "withdrawn" ? status : "pending";
}

export function parsePauseRequest(id: string, data: Record<string, unknown>): PauseRequest {
  const classes = (Array.isArray(data.classes) ? data.classes : []).map((entry) => {
    const item = record(entry);
    return {
      shiftId: str(item.shift_id),
      title: str(item.title) || "Class",
      start: dateOf(item.start),
      end: dateOf(item.end),
      studentNames: strings(item.student_names),
    };
  });
  return {
    id,
    teacherId: str(data.teacher_id),
    teacherName: str(data.teacher_name),
    shiftIds: strings(data.shift_ids),
    classes,
    reasonCategory: str(data.reason_category) || "other",
    notes: str(data.notes),
    status: statusOf(data.status),
    declineReason: str(data.decline_reason),
    reviewedByName: str(data.reviewed_by_name),
    pausedShiftIds: strings(data.paused_shift_ids),
    skippedShiftIds: (Array.isArray(data.skipped) ? data.skipped : []).map((entry) => str(record(entry).shift_id)).filter(Boolean),
    lifted: Boolean(data.lifted_at),
    createdAt: dateOf(data.created_at),
  };
}

/**
 * The request that speaks for each class: the newest one that names it.
 * A withdrawn request says nothing, so an older answer shows through.
 */
export function latestPauseRequestByShift(requests: PauseRequest[]): Map<string, PauseRequest> {
  const byShift = new Map<string, PauseRequest>();
  const newestFirst = [...requests].sort((a, b) => (b.createdAt?.getTime() ?? Infinity) - (a.createdAt?.getTime() ?? Infinity));
  for (const request of newestFirst) {
    if (request.status === "withdrawn") continue;
    for (const shiftId of request.shiftIds) {
      if (!byShift.has(shiftId)) byShift.set(shiftId, request);
    }
  }
  return byShift;
}

/** The ids of classes with a request still waiting for an admin. */
export function pendingPauseShiftIds(requests: PauseRequest[]): Set<string> {
  const ids = new Set<string>();
  for (const request of requests) {
    if (request.status === "pending") request.shiftIds.forEach((id) => ids.add(id));
  }
  return ids;
}

/** A teacher can ask to pause a class of theirs that is scheduled and has not started. */
export function canRequestPause(shift: { status: string; start: Date | null }, now = new Date(), waiting = false): boolean {
  return !waiting && shift.status === "scheduled" && Boolean(shift.start && shift.start > now);
}

/** What a request did to one class, as its teacher sees it. */
export type PauseState = "waiting" | "paused" | "declined" | "left";

/**
 * `left` is a class an approved request named but did not pause (it had
 * started or changed by then), or one whose pause an admin has lifted.
 */
export function pauseStateFor(request: PauseRequest | undefined, shiftId: string, shiftStatus: string): PauseState | null {
  if (!request) return null;
  if (request.status === "pending") return "waiting";
  if (request.status === "declined") return "declined";
  if (request.status !== "approved") return null;
  return request.pausedShiftIds.includes(shiftId) && shiftStatus === "cancelled" ? "paused" : "left";
}

/** One day of a series in the pause list. A "requested" day is already waiting for an admin. */
export type PauseDay = { id: string; start: Date; end: Date | null; state: "open" | "requested" };

/**
 * The days a teacher can ask to pause from the class they opened: that class
 * plus the upcoming scheduled classes of the same series, in date order.
 */
export function pauseDays(opened: SeriesShift, shifts: SeriesShift[], requested: ReadonlySet<string>, now = new Date(), windowDays = OFFER_WINDOW_DAYS): PauseDay[] {
  return seriesOfferDays(opened, shifts, now, windowDays).map((day) => ({
    id: day.id,
    start: day.start,
    end: day.end,
    state: requested.has(day.id) ? "requested" : "open",
  }));
}

/** The same shortcuts the offer list has: this class, the next few, this week. */
export function pauseQuickPicks(days: PauseDay[], openedId: string): OfferQuickPick[] {
  return offerQuickPicks(days.map((day) => ({ ...day, state: day.state === "requested" ? "offered" : "open" })), openedId);
}

/** The ticked days that can still be requested, in date order, capped at the server's limit. */
export function pauseSelection(days: PauseDay[], ticked: string[]): string[] {
  return days.filter((day) => day.state === "open" && ticked.includes(day.id)).map((day) => day.id).slice(0, PAUSE_REQUEST_MAX_CLASSES);
}

/** An approved request an admin can still lift: not lifted, with a paused class still ahead. */
export function canLiftPause(request: PauseRequest, now = new Date()): boolean {
  if (request.status !== "approved" || request.lifted) return false;
  return request.classes.some((item) => request.pausedShiftIds.includes(item.shiftId) && Boolean(item.start && item.start > now));
}
