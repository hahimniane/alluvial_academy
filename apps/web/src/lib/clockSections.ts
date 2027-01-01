/**
 * The two clocks a person can have: the classes they teach, and the leadership
 * duties (duties, meetings, trainings) they hold. Each has its own clock-in,
 * its own timesheet list and its own hours. The two are never added together.
 */
import { isLeadershipDuty } from "./shiftTrading.ts";

export type ClockSection = "teaching" | "leadership";

export const CLOCK_SECTIONS: readonly ClockSection[] = ["teaching", "leadership"];

/** A class is taught; every other kind of shift is a leadership duty. No category means a class. */
export function clockSectionOf(category: unknown): ClockSection {
  return isLeadershipDuty(category) ? "leadership" : "teaching";
}

/** The name people see for a section. */
export function sectionLabel(section: ClockSection) {
  return section === "leadership" ? "Leadership" : "Teaching";
}

// ---------------------------------------------------------------------------
// Hours
// ---------------------------------------------------------------------------

export type ClockedEntry = {
  section: ClockSection;
  status: string;
  /** When the person clocked in: it decides which week and month the entry belongs to. */
  clockIn: Date | null;
  /** The time the timesheet row shows as its total. */
  durationMs: number;
  /** Still clocked in: nothing to count yet. */
  running: boolean;
};

export type SectionHours = { weekMs: number; monthMs: number };

/** Monday 00:00 of the week `date` is in, on the reader's own clock. */
export function startOfClockWeek(date: Date) {
  const day = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  day.setDate(day.getDate() - (day.getDay() === 0 ? 6 : day.getDay() - 1));
  return day;
}

/**
 * The hours clocked in one section this week and this month. A rejected entry
 * never counts and neither does one that is still running.
 */
export function sectionHours(entries: readonly ClockedEntry[], section: ClockSection, now: Date): SectionHours {
  const weekStart = startOfClockWeek(now);
  const weekEnd = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7);
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 1);
  let weekMs = 0;
  let monthMs = 0;
  for (const entry of entries) {
    if (entry.section !== section || entry.running || !entry.clockIn) continue;
    if (entry.status.trim().toLowerCase() === "rejected") continue;
    if (!(entry.durationMs > 0)) continue;
    if (entry.clockIn >= weekStart && entry.clockIn < weekEnd) weekMs += entry.durationMs;
    if (entry.clockIn >= monthStart && entry.clockIn < monthEnd) monthMs += entry.durationMs;
  }
  return { weekMs, monthMs };
}

/** "3h 30m", "45m", "0h". Seconds are dropped, not rounded up. */
export function formatClockedHours(durationMs: number) {
  const minutes = Math.max(0, Math.floor((Number.isFinite(durationMs) ? durationMs : 0) / 60000));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  if (!hours) return rest ? `${rest}m` : "0h";
  return rest ? `${hours}h ${rest}m` : `${hours}h`;
}

// ---------------------------------------------------------------------------
// Which class or duty a section's clock is on
// ---------------------------------------------------------------------------

export type ClockShift = {
  category: string;
  start: Date | null;
  end: Date | null;
  /** Clocked in and not yet out. */
  clockedIn: boolean;
  id?: string;
  status?: string;
};

/** What the clock-in rules read from a class or duty. */
export type ClockWindowItem = { start: Date | null; end: Date | null; id?: string; status?: string };

/** A minute before the start until the end. */
export function inClockWindow(shift: ClockWindowItem, now: Date) {
  if (!shift.start || !shift.end) return false;
  return now.getTime() >= shift.start.getTime() - 60_000 && now <= shift.end;
}

function isCancelled(shift: ClockWindowItem) {
  return String(shift.status ?? "").trim().toLowerCase() === "cancelled";
}

/**
 * The class or duty a clock-in goes to at `now`: of those whose clock-in is
 * open, the one that started last.
 *
 * With back-to-back classes, the minute before the second one starts is also
 * the last minute of the first. A clock-in pressed then is for the class that
 * is starting. Given to the class that is ending, it is closed seconds later
 * with no time worked, and the class the teacher then teaches has no clock-in.
 */
export function openClockIn<T extends ClockWindowItem>(shifts: readonly T[], now: Date): T | null {
  return (
    shifts
      .filter((shift) => !isCancelled(shift) && inClockWindow(shift, now))
      .sort(
        (a, b) =>
          (b.start?.getTime() ?? 0) - (a.start?.getTime() ?? 0) || String(a.id ?? "").localeCompare(String(b.id ?? "")),
      )[0] ?? null
  );
}

/**
 * Clocked in to something that is not over. Everyone is clocked out at the
 * end of their class or duty, so a session still shown as open after that is
 * a page that has not caught up, and it must not hide the next clock-in.
 */
function isRunning(shift: ClockShift, now: Date) {
  return shift.clockedIn && (!shift.end || now <= shift.end);
}

/**
 * The class or duty a section's clock is on: the one the person is clocked in
 * to, otherwise the one a clock-in would go to.
 */
export function clockShiftFor<T extends ClockShift>(shifts: readonly T[], section: ClockSection, now: Date): T | null {
  const own = shifts.filter((shift) => clockSectionOf(shift.category) === section);
  return own.find((shift) => isRunning(shift, now)) ?? openClockIn(own, now);
}

/**
 * The next moment after `now` at which what can be clocked into changes: a
 * clock-in opening (a minute before a start) or a class or duty ending. Null
 * when nothing is coming.
 */
export function nextClockBoundary(shifts: readonly { start: Date | null; end: Date | null }[], now: Date): Date | null {
  let next: number | null = null;
  const consider = (at: number) => {
    if (at > now.getTime() && (next === null || at < next)) next = at;
  };
  for (const shift of shifts) {
    if (shift.start) consider(shift.start.getTime() - 60_000);
    if (shift.end) consider(shift.end.getTime());
  }
  return next === null ? null : new Date(next);
}

/** How many days either side of today an open page re-reads for its clock. */
export const CLOCK_WINDOW_DAYS = 1;

/**
 * `current` with the classes around `now` replaced by `fresh`, the ones just
 * read again: a class deleted or moved out of those days goes, and the rest
 * of the list stays as it was.
 */
export function mergeClockShifts<T extends { id: string; start: Date | null }>(
  current: readonly T[],
  fresh: readonly T[],
  now: Date,
): T[] {
  const day = 24 * 60 * 60 * 1000;
  const from = now.getTime() - CLOCK_WINDOW_DAYS * day;
  const to = now.getTime() + CLOCK_WINDOW_DAYS * day;
  const freshIds = new Set(fresh.map((shift) => shift.id));
  const kept = current.filter((shift) => {
    if (freshIds.has(shift.id)) return false;
    const start = shift.start?.getTime();
    return start === undefined || start < from || start > to;
  });
  return [...kept, ...fresh].sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0));
}

/** The class or duty the person is clocked in to right now, whichever section it is in. */
export function runningShift<T extends ClockShift>(shifts: readonly T[], now: Date): T | null {
  return shifts.find((shift) => isRunning(shift, now)) ?? null;
}

export type SectionSignal = "running" | "ready" | null;

/** What a section is asking for: a session is running, or a clock-in is open. */
export function sectionSignal(shifts: readonly ClockShift[], section: ClockSection, now: Date): SectionSignal {
  const shift = clockShiftFor(shifts, section, now);
  if (!shift) return null;
  return shift.clockedIn ? "running" : "ready";
}

/**
 * The sections a person has: one for each kind of shift or timesheet entry
 * they own. Somebody with nothing yet has Teaching.
 */
export function sectionsOf(shifts: readonly ClockShift[], entries: readonly { section: ClockSection }[]): ClockSection[] {
  const found = new Set<ClockSection>();
  shifts.forEach((shift) => found.add(clockSectionOf(shift.category)));
  entries.forEach((entry) => found.add(entry.section));
  const sections = CLOCK_SECTIONS.filter((section) => found.has(section));
  return sections.length ? sections : ["teaching"];
}

/**
 * The section to open on: the one with a running session, then the one with a
 * clock-in open, then the first one the person has.
 */
export function initialSection(shifts: readonly ClockShift[], sections: readonly ClockSection[], now: Date): ClockSection {
  const signals = sections.map((section) => ({ section, signal: sectionSignal(shifts, section, now) }));
  return (
    signals.find((item) => item.signal === "running")?.section ??
    signals.find((item) => item.signal === "ready")?.section ??
    sections[0] ??
    "teaching"
  );
}
