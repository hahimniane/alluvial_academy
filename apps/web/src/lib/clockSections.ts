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
};

/** A minute before the start until the end. */
function inClockWindow(shift: ClockShift, now: Date) {
  if (!shift.start || !shift.end) return false;
  return now.getTime() >= shift.start.getTime() - 60_000 && now <= shift.end;
}

/**
 * The class or duty a section's clock is on: the one the person is clocked in
 * to, otherwise the earliest one whose clock-in is open.
 */
export function clockShiftFor<T extends ClockShift>(shifts: readonly T[], section: ClockSection, now: Date): T | null {
  const own = shifts.filter((shift) => clockSectionOf(shift.category) === section);
  const running = own.find((shift) => shift.clockedIn);
  if (running) return running;
  return (
    own
      .filter((shift) => inClockWindow(shift, now))
      .sort((a, b) => (a.start?.getTime() ?? 0) - (b.start?.getTime() ?? 0))[0] ?? null
  );
}

/** The class or duty the person is clocked in to right now, whichever section it is in. */
export function runningShift<T extends ClockShift>(shifts: readonly T[]): T | null {
  return shifts.find((shift) => shift.clockedIn) ?? null;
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
