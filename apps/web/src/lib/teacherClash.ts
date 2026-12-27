/**
 * Does a time a teacher is about to pick land on a class they already have?
 *
 * The server refuses a reschedule or a claim that overlaps another class, but
 * it can only do that after the teacher has confirmed. This is the same rule,
 * run on the classes the page already holds, so the teacher is told while
 * still choosing. The server check stays: it is the one that counts.
 *
 * Pure: no Firebase import, so it runs under `node --test`.
 */

import { instantForWallTime, parseTimeString } from "./timeZoneConvert.ts";

export type OwnClass = { id: string; title?: string; start: Date | null; end: Date | null; status: string };

const toDate = (v: unknown): Date | null => {
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v;
  if (v !== null && typeof v === "object" && typeof (v as { toDate?: unknown }).toDate === "function") {
    const d = (v as { toDate: () => Date }).toDate();
    return d instanceof Date && !Number.isNaN(d.getTime()) ? d : null;
  }
  return null;
};

const text = (v: unknown): string => (typeof v === "string" ? v.trim() : "");

/** A teacher's class as the clash check needs it, from a `teaching_shifts` document. */
export function ownClassOf(id: string, data: Record<string, unknown>): OwnClass {
  return {
    id,
    title: text(data.custom_name) || text(data.auto_generated_name) || text(data.subject_display_name) || text(data.subject),
    start: toDate(data.shift_start),
    end: toDate(data.shift_end),
    status: text(data.status),
  };
}

/**
 * How many dates the server left out of a repeating class because the teacher
 * already has a class then, read from what `createShiftTemplate` /
 * `updateShiftTemplate` answer. Anything unreadable counts as none.
 */
export function skippedClashCount(result: unknown): number {
  const generated = (result as { generated?: { skippedConflicts?: unknown } } | null | undefined)?.generated;
  const n = Number(generated?.skippedConflicts);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** The sentence added to a "saved" message when dates were left out, or "" when none were. */
export function skippedClashNote(count: number): string {
  if (!(count > 0)) return "";
  return count === 1
    ? " 1 date was left out because the teacher already has a class at that time."
    : ` ${count} dates were left out because the teacher already has a class at that time.`;
}

/**
 * The teacher's class that overlaps `start`–`end`, the earliest when there are
 * several, or null when the time is free. A class that ends exactly when the
 * other begins is not a clash. Cancelled and deleted classes hold no time.
 */
export function findOwnClash<T extends OwnClass>(classes: readonly T[], start: Date, end: Date, excludeId?: string): T | null {
  let found: T | null = null;
  for (const c of classes) {
    if (c.id === excludeId || !c.start || !c.end) continue;
    const status = c.status.toLowerCase();
    if (status === "cancelled" || status === "deleted") continue;
    if (start < c.end && end > c.start && (found === null || c.start < (found.start as Date))) found = c;
  }
  return found;
}

/* ------------------------------------------------- job board slots -- */

const WEEKDAY_PREFIXES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/** 0 (Sunday) to 6 for "Mon", "Monday", "monday"; null for anything else. */
export function weekdayIndex(day: string): number | null {
  const index = WEEKDAY_PREFIXES.indexOf(String(day ?? "").trim().slice(0, 3).toLowerCase());
  return index >= 0 ? index : null;
}

/** The calendar date `zone`'s wall clock shows at that instant. */
function dateInZone(instant: Date, zone: string): { y: number; m: number; d: number } {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(instant);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  return { y: get("year"), m: get("month"), d: get("day") };
}

export type SlotClash<T extends OwnClass> = { clash: T; start: Date; end: Date };

/**
 * A job-board slot is a time of day ("4:00 PM - 5:00 PM") on the request's
 * days, in the family's time zone: a weekly class that does not exist yet.
 * This reads it as its occurrences over the coming `weeks` and returns the
 * first one that lands on a class the teacher already has, or null.
 *
 * Two weeks is enough to meet every weekly class the teacher teaches and still
 * short enough that a single one-off class far ahead does not flag a slot that
 * is free every other week.
 */
export function findSlotClash<T extends OwnClass>(
  classes: readonly T[],
  days: readonly string[],
  slot: string,
  familyZone: string,
  now: Date,
  weeks = 2,
): SlotClash<T> | null {
  const wanted = new Set(days.map(weekdayIndex).filter((n): n is number => n !== null));
  const parts = String(slot ?? "").trim().split(/\s*[-–]\s*/);
  if (wanted.size === 0 || parts.length !== 2 || !familyZone) return null;
  const from = parseTimeString(parts[0]);
  const to = parseTimeString(parts[1]);
  if (!from || !to) return null;
  let minutes = to.hour * 60 + to.minute - (from.hour * 60 + from.minute);
  if (minutes <= 0) minutes += 24 * 60;

  let today: { y: number; m: number; d: number };
  try {
    today = dateInZone(now, familyZone);
  } catch {
    return null;
  }
  for (let i = 0; i < weeks * 7; i += 1) {
    const date = new Date(Date.UTC(today.y, today.m - 1, today.d + i));
    if (!wanted.has(date.getUTCDay())) continue;
    const start = instantForWallTime(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate(), from.hour, from.minute, familyZone);
    const end = new Date(start.getTime() + minutes * 60_000);
    if (end <= now) continue;
    const clash = findOwnClash(classes, start, end);
    if (clash) return { clash, start, end };
  }
  return null;
}
