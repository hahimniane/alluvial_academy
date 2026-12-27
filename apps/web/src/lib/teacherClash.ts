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
