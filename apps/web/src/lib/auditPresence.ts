/**
 * What the Zoom room recorded for a class the audit lists as missed.
 *
 * A class is missed when nobody clocked in. That is not the same as nobody
 * teaching: a teacher who taught and forgot the clock looks exactly like one
 * who never came, and the audit used to give a coach no way to tell them
 * apart before deciding on a missed-class penalty. The hub bot writes an
 * arrival and a departure for everyone it sees in a room
 * (class_presence_events/{shiftId}/events), so the evidence already exists.
 *
 * Pure arithmetic: the reading is loadMissedClassPresence in adminAuditData.
 */

export type PresenceEvent = { uid: string; role: string | null; type: "arrived" | "departed"; atMs: number };

export type ClassPresence = {
  /** The bot reported on this class at all. Without that, nothing is known. */
  recorded: boolean;
  /** Minutes the teacher was in the room between the class's start and end. */
  teacherMinutes: number;
  /** Students the bot saw in the room. */
  studentsSeen: number;
};

/** Minutes worth mentioning: below this a teacher only passed through. */
export const MIN_PRESENCE_MINUTES = 5;

const toMs = (v: unknown): number | null => {
  if (v === null || v === undefined) return null;
  if (v instanceof Date) return v.getTime();
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "object" && typeof (v as { toDate?: unknown }).toDate === "function") {
    const d = (v as { toDate: () => Date }).toDate();
    return d instanceof Date && Number.isFinite(d.getTime()) ? d.getTime() : null;
  }
  const parsed = new Date(String(v)).getTime();
  return Number.isFinite(parsed) ? parsed : null;
};

/** A stored event, or null when it cannot be read as one. */
export function presenceEventOf(data: Record<string, unknown>): PresenceEvent | null {
  const atMs = toMs(data.at);
  const uid = String(data.uid ?? "").trim();
  const type = String(data.type ?? "").trim();
  if (atMs === null || !uid || (type !== "arrived" && type !== "departed")) return null;
  return { uid, role: data.role === null || data.role === undefined ? null : String(data.role), type, atMs };
}

/**
 * How long the teacher was in the room during the class, and how many
 * students were seen. Time before the start or after the end does not count,
 * and somebody still in the room when the class ends is counted up to the end.
 */
export function classPresence(events: readonly PresenceEvent[], teacherId: string, startMs: number, endMs: number): ClassPresence {
  if (events.length === 0) return { recorded: false, teacherMinutes: 0, studentsSeen: 0 };
  const mine = events.filter((e) => e.uid === teacherId).sort((a, b) => a.atMs - b.atMs);
  let enteredAt: number | null = null;
  let total = 0;
  for (const e of mine) {
    if (e.type === "arrived") {
      if (enteredAt === null) enteredAt = e.atMs;
    } else if (enteredAt !== null) {
      total += Math.max(0, Math.min(e.atMs, endMs) - Math.max(enteredAt, startMs));
      enteredAt = null;
    }
  }
  if (enteredAt !== null) total += Math.max(0, endMs - Math.max(enteredAt, startMs));
  const students = new Set(events.filter((e) => e.role === "student").map((e) => e.uid));
  return { recorded: true, teacherMinutes: Math.floor(total / 60000), studentsSeen: students.size };
}

/** The teacher was in the room for at least half of the class. */
export function taughtWithoutClockIn(p: ClassPresence, scheduledHours: number): boolean {
  return p.recorded && p.teacherMinutes >= MIN_PRESENCE_MINUTES && p.teacherMinutes >= scheduledHours * 60 * 0.5;
}

/**
 * A missed class, and the double-booked copies that share its hour. When one
 * class is entered twice the room belongs to one copy only, and which copy
 * the audit keeps as the missed one is arbitrary, so the record of the hour
 * may sit under either.
 */
export type MissedClass = { shiftId: string; startMs: number; endMs: number; sameHourShiftIds?: readonly string[] };

/**
 * The fullest of several records of the same hour: the one with the most
 * teacher time. Records are compared, never added: two copies of one class
 * are one hour of teaching.
 */
export function fullestPresence(records: readonly ClassPresence[]): ClassPresence {
  const recorded = records.filter((r) => r.recorded);
  if (recorded.length === 0) return { recorded: false, teacherMinutes: 0, studentsSeen: 0 };
  return recorded.reduce((best, r) =>
    r.teacherMinutes > best.teacherMinutes || (r.teacherMinutes === best.teacherMinutes && r.studentsSeen > best.studentsSeen) ? r : best,
  );
}

/**
 * For each missed class, the double-booked copies the audit attached to it
 * (`doubleBookedWith`), read from the audit's stored class rows.
 */
export function sameHourCopies(detailedShifts: ReadonlyArray<Record<string, unknown>>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const s of detailedShifts) {
    const id = String(s.id ?? "").trim();
    const kept = String(s.doubleBookedWith ?? "").trim();
    if (!id || !kept || id === kept) continue;
    (out[kept] ??= []).push(id);
  }
  return out;
}
