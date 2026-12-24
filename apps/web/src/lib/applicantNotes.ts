/**
 * Internal notes and ownership on a student application — pure logic.
 *
 * Both live at the top level of the application document (`enrollments/{id}`,
 * or `enrollment_drafts/{id}` for an unfinished one), never under `metadata`:
 * teachers may write `metadata` when they accept a job, and only admins can
 * read these collections, so the notes stay internal.
 *
 *   admin_notes:        [{ id, text, author_id, author_name, created_at,
 *                          edited_at, edited_by_name }]
 *   assigned_admin:     { id, name, assigned_at, assigned_by_id,
 *                         assigned_by_name } | null
 *   assignment_history: [{ to_id, to_name, by_id, by_name, at }]
 *
 * A submitted application also carries `source_draft_id`, the unfinished
 * application it grew out of, so what admins wrote while it was unfinished
 * stays with it (see `inheritDraftNotes`).
 *
 * Timestamps are whatever the caller stores (a Firestore Timestamp); this file
 * only ever reads them through a `toDate()`, so it needs no Firebase import and
 * runs under `node --test`.
 */

type Data = Record<string, unknown>;

/** Long enough for a pasted conversation; keeps a busy application well under the document limit. */
export const NOTE_MAX_LENGTH = 8000;

/** Which collection a document of notes lives in. */
export type NotesCollection = "enrollments" | "enrollment_drafts";

/**
 * A note as the screen reads it. `docId` says which document holds it;
 * `fromDraft` says that document is the unfinished application this one grew
 * out of, which is where an edit or a delete has to go.
 */
export type ApplicantNote = {
  id: string;
  docId: string;
  fromDraft: boolean;
  text: string;
  authorId: string;
  authorName: string;
  createdAt: Date | null;
  editedAt: Date | null;
  editedByName: string | null;
};

/** A note as it is stored. `T` is the stored timestamp type. */
export type StoredNote<T> = {
  id: string;
  text: string;
  author_id: string;
  author_name: string;
  created_at: T;
  edited_at: T | null;
  edited_by_name: string | null;
};

export type ApplicantAssignment = {
  id: string;
  name: string;
  assignedAt: Date | null;
  assignedById: string;
  assignedByName: string;
};

export type AssignmentHistoryEntry = {
  toId: string;
  toName: string;
  byId: string;
  byName: string;
  at: Date | null;
};

export type Person = { id: string; name: string };

const record = (value: unknown): Data =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Data) : {};

const str = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

/** Text keeps its line breaks and inner spacing; only the ends are trimmed. */
const body = (value: unknown): string => (typeof value === "string" ? value.replace(/^\s+|\s+$/g, "") : "");

export const toDate = (value: unknown): Date | null => {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const candidate = value as { toDate?: () => Date } | null;
  if (candidate && typeof candidate === "object" && typeof candidate.toDate === "function") {
    const date = candidate.toDate();
    return date instanceof Date && !Number.isNaN(date.getTime()) ? date : null;
  }
  return null;
};

/** Reads one document's `admin_notes`, skipping anything malformed. */
export function readNotes(raw: unknown, docId: string, fromDraft = false): ApplicantNote[] {
  if (!Array.isArray(raw)) return [];
  const notes: ApplicantNote[] = [];
  for (const item of raw) {
    const data = record(item);
    const id = str(data.id);
    const text = body(data.text);
    if (!id || !text) continue;
    notes.push({
      id,
      docId,
      fromDraft,
      text,
      authorId: str(data.author_id),
      authorName: str(data.author_name) || "Admin",
      createdAt: toDate(data.created_at),
      editedAt: toDate(data.edited_at),
      editedByName: str(data.edited_by_name) || null,
    });
  }
  return notes;
}

/**
 * Every note from every document behind one card, oldest first so they read
 * like the conversation they record. A note listed twice is shown once.
 */
export function mergeGroupNotes(lists: ApplicantNote[][]): ApplicantNote[] {
  const seen = new Set<string>();
  const merged: ApplicantNote[] = [];
  for (const list of lists) {
    for (const note of list) {
      const key = `${note.docId}::${note.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push(note);
    }
  }
  return merged
    .map((note, index) => ({ note, index }))
    .sort((a, b) => {
      const at = a.note.createdAt?.getTime() ?? 0;
      const bt = b.note.createdAt?.getTime() ?? 0;
      return at !== bt ? at - bt : a.index - b.index;
    })
    .map(({ note }) => note);
}

/** Why this text cannot be saved, or null when it can. */
export function noteTextError(text: string): string | null {
  const clean = body(text);
  if (!clean) return "Write something before saving the note.";
  if (clean.length > NOTE_MAX_LENGTH) return `Notes can be up to ${NOTE_MAX_LENGTH} characters.`;
  return null;
}

export function buildNote<T>(input: {
  id: string;
  text: string;
  author: Person;
  createdAt: T;
}): StoredNote<T> {
  const error = noteTextError(input.text);
  if (error) throw new Error(error);
  if (!input.id) throw new Error("A note needs an id.");
  if (!input.author.id) throw new Error("Sign in with an administrator account before adding a note.");
  return {
    id: input.id,
    text: body(input.text),
    author_id: input.author.id,
    author_name: input.author.name.trim() || "Admin",
    created_at: input.createdAt,
    edited_at: null,
    edited_by_name: null,
  };
}

/** Only the admin who wrote a note may change it. Everyone else reads it. */
export function canEditNote(note: { authorId: string }, uid: string | null | undefined): boolean {
  return Boolean(uid) && note.authorId === uid;
}

const storedAuthor = (item: unknown): string => str(record(item).author_id);
const storedId = (item: unknown): string => str(record(item).id);

/**
 * The stored array with one note's text replaced. Every other element is
 * passed back untouched, timestamps included, so a transaction can write the
 * whole array back.
 */
export function replaceNoteText<T>(
  raw: unknown,
  noteId: string,
  editor: Person,
  text: string,
  editedAt: T,
): unknown[] {
  const list = Array.isArray(raw) ? raw : [];
  const index = list.findIndex((item) => storedId(item) === noteId);
  if (index < 0) throw new Error("This note no longer exists. Reload the list to see the latest notes.");
  if (!canEditNote({ authorId: storedAuthor(list[index]) }, editor.id)) {
    throw new Error("Only the admin who wrote this note can change it.");
  }
  const error = noteTextError(text);
  if (error) throw new Error(error);
  const next = [...list];
  next[index] = {
    ...record(list[index]),
    text: body(text),
    edited_at: editedAt,
    edited_by_name: editor.name.trim() || "Admin",
  };
  return next;
}

/** The stored array without one note. Only its author may remove it. */
export function removeNote(raw: unknown, noteId: string, uid: string): unknown[] {
  const list = Array.isArray(raw) ? raw : [];
  const index = list.findIndex((item) => storedId(item) === noteId);
  if (index < 0) throw new Error("This note no longer exists. Reload the list to see the latest notes.");
  if (!canEditNote({ authorId: storedAuthor(list[index]) }, uid)) {
    throw new Error("Only the admin who wrote this note can delete it.");
  }
  return list.filter((_, i) => i !== index);
}

export function readAssignment(raw: unknown): ApplicantAssignment | null {
  const data = record(raw);
  const id = str(data.id);
  if (!id) return null;
  return {
    id,
    name: str(data.name) || "Admin",
    assignedAt: toDate(data.assigned_at),
    assignedById: str(data.assigned_by_id),
    assignedByName: str(data.assigned_by_name),
  };
}

export function readAssignmentHistory(raw: unknown): AssignmentHistoryEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item) => {
    const data = record(item);
    return {
      toId: str(data.to_id),
      toName: str(data.to_name),
      byId: str(data.by_id),
      byName: str(data.by_name),
      at: toDate(data.at),
    };
  });
}

/**
 * One owner for a card. Every document of a family class is written together,
 * so they agree; if an older write left them apart, the latest assignment wins.
 */
export function groupAssignment(list: (ApplicantAssignment | null)[]): ApplicantAssignment | null {
  let best: ApplicantAssignment | null = null;
  for (const item of list) {
    if (!item) continue;
    if (!best || (item.assignedAt?.getTime() ?? 0) > (best.assignedAt?.getTime() ?? 0)) best = item;
  }
  return best;
}

/** Every document's history, oldest first. */
export function mergeAssignmentHistory(lists: AssignmentHistoryEntry[][]): AssignmentHistoryEntry[] {
  const seen = new Set<string>();
  const merged: AssignmentHistoryEntry[] = [];
  for (const entry of lists.flat()) {
    const key = `${entry.toId}|${entry.byId}|${entry.at?.getTime() ?? ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(entry);
  }
  return merged.sort((a, b) => (a.at?.getTime() ?? 0) - (b.at?.getTime() ?? 0));
}

/** The notes and owner read from one document. */
export type NotesBundle = {
  adminNotes: ApplicantNote[];
  assignedAdmin: ApplicantAssignment | null;
  assignmentHistory: AssignmentHistoryEntry[];
};

/** Where a note is stored, given the collection of the card it is shown on. */
export function noteCollection(note: { fromDraft: boolean }, cardCollection: NotesCollection): NotesCollection {
  return note.fromDraft ? "enrollment_drafts" : cardCollection;
}

/** Reads one document's notes and owner. `fromDraft` marks the notes as stored on a linked draft. */
export function readBundle(data: Data, docId: string, fromDraft = false): NotesBundle {
  return {
    adminNotes: readNotes(data.admin_notes, docId, fromDraft),
    assignedAdmin: readAssignment(data.assigned_admin),
    assignmentHistory: readAssignmentHistory(data.assignment_history),
  };
}

/**
 * A submitted application together with the unfinished one it grew out of.
 * The draft's notes are listed with its own. The draft's owner stands until
 * the application itself is assigned or unassigned: `ownerDecided` is true
 * once its document has an `assigned_admin` field at all, null included, so
 * removing the assignment does not bring the draft's owner back.
 */
export function inheritDraftNotes(own: NotesBundle, ownerDecided: boolean, draft: NotesBundle | null): NotesBundle {
  if (!draft) return own;
  return {
    adminNotes: mergeGroupNotes([draft.adminNotes, own.adminNotes]),
    assignedAdmin: ownerDecided ? own.assignedAdmin : draft.assignedAdmin,
    assignmentHistory: mergeAssignmentHistory([draft.assignmentHistory, own.assignmentHistory]),
  };
}

/** True once the application's own document says who owns it, or that nobody does. */
export function ownerDecided(data: Data): boolean {
  return Object.prototype.hasOwnProperty.call(data, "assigned_admin");
}

export function buildAssignment<T>(to: Person, by: Person, at: T) {
  if (!to.id) throw new Error("Choose an admin to assign.");
  return {
    id: to.id,
    name: to.name.trim() || "Admin",
    assigned_at: at,
    assigned_by_id: by.id,
    assigned_by_name: by.name.trim() || "Admin",
  };
}

/** `to` is null when the application is unassigned. */
export function buildHistoryEntry<T>(to: Person | null, by: Person, at: T) {
  return {
    to_id: to?.id ?? "",
    to_name: to ? to.name.trim() || "Admin" : "",
    by_id: by.id,
    by_name: by.name.trim() || "Admin",
    at,
  };
}

/** The card label: "Assigned to: Aisha Bah", with "(you)" for the signed-in admin. */
export function assignedLabel(assignment: ApplicantAssignment | null, uid?: string | null): string {
  if (!assignment) return "Unassigned";
  return `Assigned to: ${assignment.name}${uid && assignment.id === uid ? " (you)" : ""}`;
}

export function isAssignedTo(assignment: ApplicantAssignment | null, uid: string | null | undefined): boolean {
  return Boolean(uid) && assignment?.id === uid;
}

/** One line per change, for the ownership dialog. */
export function historyLine(entry: AssignmentHistoryEntry): string {
  const by = entry.byName || "An admin";
  if (!entry.toId) return `${by} removed the assignment`;
  if (entry.toId === entry.byId) return `${by} claimed it`;
  return `${by} assigned it to ${entry.toName || "an admin"}`;
}

export function notesCountLabel(count: number): string {
  if (count <= 0) return "Add note";
  return `${count} ${count === 1 ? "note" : "notes"}`;
}

/** "Dec 24, 2026, 3:05 PM" in the reader's own time zone. */
export function formatNoteTime(date: Date | null, timeZone?: string): string {
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  }).format(date);
}

/** Admins for the picker: the signed-in admin first, then by name. */
export function sortAssignable(people: Person[], uid: string | null | undefined): Person[] {
  const byId = new Map<string, Person>();
  for (const person of people) if (person.id) byId.set(person.id, person);
  return [...byId.values()].sort((a, b) => {
    if (uid && a.id === uid) return -1;
    if (uid && b.id === uid) return 1;
    return a.name.toLowerCase().localeCompare(b.name.toLowerCase());
  });
}

// ─── How a thread of notes is shown ───────────────────────────────────────

/** Two letters for the round badge beside a name: "Aisha Bah" → "AB". */
export function initialsOf(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return "A";
  const first = [...words[0]];
  const second = words.length > 1 ? [...words[words.length - 1]][0] : first[1];
  return `${first[0] ?? ""}${second ?? ""}`.toUpperCase();
}

/**
 * Which of `count` badge colours a person gets. It depends only on who they
 * are, so the same admin has the same colour on every card and every note.
 */
export function avatarTone(id: string, count: number): number {
  if (count <= 0) return 0;
  let hash = 0;
  for (const char of id) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) % 1_000_003;
  return hash % count;
}

/**
 * "just now", "12 min ago", "3 h ago", "2 days ago"; nothing once it is a week
 * old. A note saved a moment after the screen last read the clock is "just
 * now" too, not a time in the future.
 */
export function relativeTime(date: Date | null, now: Date): string {
  if (!date) return "";
  const minutes = Math.floor((now.getTime() - date.getTime()) / 60_000);
  if (minutes < -2) return "";
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return days === 1 ? "1 day ago" : `${days} days ago`;
  return "";
}

const zone = (timeZone?: string) => (timeZone ? { timeZone } : {});

/** The calendar day a moment falls on, in the reader's time zone. */
const dayKey = (date: Date, timeZone?: string) =>
  new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", ...zone(timeZone) }).format(date);

/** The day before `now`'s, found by walking back so a 23 or 25 hour day cannot skip it. */
function previousDayKey(now: Date, timeZone?: string) {
  const today = dayKey(now, timeZone);
  for (let hours = 1; hours <= 26; hours += 1) {
    const key = dayKey(new Date(now.getTime() - hours * 3_600_000), timeZone);
    if (key !== today) return key;
  }
  return "";
}

/** The heading over a day of notes: "Today", "Yesterday", or "Wed, Dec 23, 2026". */
export function dayLabel(date: Date, now: Date, timeZone?: string): string {
  const key = dayKey(date, timeZone);
  if (key === dayKey(now, timeZone)) return "Today";
  if (key === previousDayKey(now, timeZone)) return "Yesterday";
  return new Intl.DateTimeFormat("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    ...zone(timeZone),
  }).format(date);
}

/** "3:05 PM", for a line that already sits under its day. */
export function formatNoteClock(date: Date | null, timeZone?: string): string {
  if (!date) return "";
  return new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", ...zone(timeZone) }).format(date);
}

export type TimelineItem =
  | { kind: "day"; key: string; label: string }
  | { kind: "note"; key: string; note: ApplicantNote }
  | { kind: "event"; key: string; text: string; at: Date | null };

/**
 * Notes and ownership changes in the order they happened, with a heading
 * where each day starts — the whole story of an application in one column.
 */
export function buildTimeline(
  notes: ApplicantNote[],
  history: AssignmentHistoryEntry[],
  now: Date,
  timeZone?: string,
): TimelineItem[] {
  const entries: { at: Date | null; order: number; item: TimelineItem }[] = [];
  notes.forEach((note, index) =>
    entries.push({ at: note.createdAt, order: index, item: { kind: "note", key: `note:${note.docId}:${note.id}`, note } }),
  );
  history.forEach((entry, index) =>
    entries.push({
      at: entry.at,
      order: notes.length + index,
      item: { kind: "event", key: `event:${index}:${entry.at?.getTime() ?? ""}`, text: historyLine(entry), at: entry.at },
    }),
  );
  entries.sort((a, b) => {
    const at = a.at?.getTime() ?? 0;
    const bt = b.at?.getTime() ?? 0;
    return at !== bt ? at - bt : a.order - b.order;
  });

  const timeline: TimelineItem[] = [];
  let day = "";
  for (const entry of entries) {
    if (entry.at) {
      const key = dayKey(entry.at, timeZone);
      if (key !== day) {
        day = key;
        timeline.push({ kind: "day", key: `day:${key}`, label: dayLabel(entry.at, now, timeZone) });
      }
    }
    timeline.push(entry.item);
  }
  return timeline;
}

/** The most recent note, for the line a card shows without being opened. */
export function latestNote(notes: ApplicantNote[]): ApplicantNote | null {
  let latest: ApplicantNote | null = null;
  for (const note of notes) {
    if (!latest || (note.createdAt?.getTime() ?? 0) >= (latest.createdAt?.getTime() ?? 0)) latest = note;
  }
  return latest;
}

/** A note on one line: line breaks become spaces, and a long one is cut. */
export function previewText(text: string, max = 160): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

/** "3 notes · 2 admins": how much has been written and by how many people. */
export function notesSummary(notes: ApplicantNote[]): string {
  if (notes.length === 0) return "No notes yet";
  const authors = new Set(notes.map((note) => note.authorId || note.authorName)).size;
  return `${notes.length} ${notes.length === 1 ? "note" : "notes"} · ${authors} ${authors === 1 ? "admin" : "admins"}`;
}
