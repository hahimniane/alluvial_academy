import test from "node:test";
import assert from "node:assert/strict";
import {
  NOTE_MAX_LENGTH,
  assignedLabel,
  avatarTone,
  buildAssignment,
  buildHistoryEntry,
  buildNote,
  buildTimeline,
  canEditNote,
  dayLabel,
  formatNoteClock,
  formatNoteTime,
  groupAssignment,
  historyLine,
  inheritDraftNotes,
  initialsOf,
  isAssignedTo,
  latestNote,
  mergeAssignmentHistory,
  mergeGroupNotes,
  noteCollection,
  noteTextError,
  notesCountLabel,
  notesSummary,
  ownerDecided,
  previewText,
  readAssignment,
  readAssignmentHistory,
  readBundle,
  readNotes,
  relativeTime,
  removeNote,
  replaceNoteText,
  sortAssignable,
  toDate,
} from "../applicantNotes.ts";

/** Stands in for a Firestore Timestamp: anything with a toDate(). */
const ts = (iso: string) => ({ toDate: () => new Date(iso) });

const stored = (over: Record<string, unknown> = {}) => ({
  id: "n1",
  text: "Called the mother.",
  author_id: "admin-a",
  author_name: "Aisha Bah",
  created_at: ts("2026-12-01T10:00:00Z"),
  edited_at: null,
  edited_by_name: null,
  ...over,
});

const aisha = { id: "admin-a", name: "Aisha Bah" };
const bilal = { id: "admin-b", name: "Bilal Sow" };

test("readNotes parses stored notes and keeps which document holds them", () => {
  const notes = readNotes([stored()], "doc-1");
  assert.equal(notes.length, 1);
  assert.equal(notes[0].docId, "doc-1");
  assert.equal(notes[0].authorName, "Aisha Bah");
  assert.equal(notes[0].createdAt?.toISOString(), "2026-12-01T10:00:00.000Z");
  assert.equal(notes[0].editedAt, null);
  assert.equal(notes[0].editedByName, null);
});

test("readNotes keeps line breaks and skips malformed entries", () => {
  const notes = readNotes(
    [stored({ text: "  Line one\n\n  Line two  " }), stored({ id: "" }), stored({ id: "n3", text: "   " }), "junk", null],
    "doc-1",
  );
  assert.equal(notes.length, 1);
  assert.equal(notes[0].text, "Line one\n\n  Line two");
  assert.deepEqual(readNotes(undefined, "doc-1"), []);
  assert.deepEqual(readNotes({ not: "an array" }, "doc-1"), []);
});

test("readNotes falls back to Admin when the author name is missing", () => {
  assert.equal(readNotes([stored({ author_name: "" })], "d")[0].authorName, "Admin");
});

test("mergeGroupNotes merges every document of a family class, oldest first", () => {
  const first = readNotes(
    [stored({ id: "a", created_at: ts("2026-12-03T09:00:00Z") }), stored({ id: "b", created_at: ts("2026-12-01T09:00:00Z") })],
    "doc-1",
  );
  const second = readNotes([stored({ id: "c", created_at: ts("2026-12-02T09:00:00Z") })], "doc-2");
  const merged = mergeGroupNotes([first, second]);
  assert.deepEqual(merged.map((n) => n.id), ["b", "c", "a"]);
  assert.deepEqual(merged.map((n) => n.docId), ["doc-1", "doc-2", "doc-1"]);
});

test("mergeGroupNotes shows a duplicated note once but keeps same ids on different documents", () => {
  const one = readNotes([stored()], "doc-1");
  const merged = mergeGroupNotes([one, one, readNotes([stored()], "doc-2")]);
  assert.equal(merged.length, 2);
});

test("mergeGroupNotes keeps the original order for notes with the same or no time", () => {
  const notes = readNotes(
    [stored({ id: "x", created_at: null }), stored({ id: "y", created_at: null }), stored({ id: "z", created_at: null })],
    "d",
  );
  assert.deepEqual(mergeGroupNotes([notes]).map((n) => n.id), ["x", "y", "z"]);
});

test("buildNote stores the author, trimmed text and no edit yet", () => {
  const at = ts("2026-12-24T12:00:00Z");
  const note = buildNote({ id: "n9", text: "\n Agreed on Tuesdays.\nWill confirm Friday. \n", author: aisha, createdAt: at });
  assert.deepEqual(note, {
    id: "n9",
    text: "Agreed on Tuesdays.\nWill confirm Friday.",
    author_id: "admin-a",
    author_name: "Aisha Bah",
    created_at: at,
    edited_at: null,
    edited_by_name: null,
  });
});

test("buildNote refuses empty, oversized or anonymous notes", () => {
  assert.throws(() => buildNote({ id: "n", text: "   ", author: aisha, createdAt: 1 }), /Write something/);
  assert.throws(() => buildNote({ id: "n", text: "x".repeat(NOTE_MAX_LENGTH + 1), author: aisha, createdAt: 1 }), /up to/);
  assert.throws(() => buildNote({ id: "n", text: "hi", author: { id: "", name: "" }, createdAt: 1 }), /Sign in/);
  assert.equal(buildNote({ id: "n", text: "hi", author: { id: "u", name: " " }, createdAt: 1 }).author_name, "Admin");
});

test("noteTextError accepts text up to the limit", () => {
  assert.equal(noteTextError("x".repeat(NOTE_MAX_LENGTH)), null);
  assert.match(noteTextError("") ?? "", /Write something/);
});

test("canEditNote allows only the note's author", () => {
  const [note] = readNotes([stored()], "d");
  assert.equal(canEditNote(note, "admin-a"), true);
  assert.equal(canEditNote(note, "admin-b"), false);
  assert.equal(canEditNote(note, null), false);
  assert.equal(canEditNote({ authorId: "" }, ""), false);
});

test("replaceNoteText changes one note and passes the others back untouched", () => {
  const other = stored({ id: "n2", author_id: "admin-b", text: "Theirs" });
  const raw = [stored(), other];
  const edited = replaceNoteText(raw, "n1", aisha, " Called twice. ", "EDITED_AT");
  assert.equal(edited.length, 2);
  assert.equal(edited[1], other);
  const changed = edited[0] as Record<string, unknown>;
  assert.equal(changed.text, "Called twice.");
  assert.equal(changed.edited_at, "EDITED_AT");
  assert.equal(changed.edited_by_name, "Aisha Bah");
  assert.equal(changed.created_at, raw[0].created_at);
  assert.equal(changed.author_id, "admin-a");
  // The input array is not mutated.
  assert.equal(raw[0].text, "Called the mother.");
});

test("replaceNoteText refuses another admin's note, a missing note, and empty text", () => {
  assert.throws(() => replaceNoteText([stored()], "n1", bilal, "Mine now", 1), /Only the admin who wrote/);
  assert.throws(() => replaceNoteText([stored()], "gone", aisha, "x", 1), /no longer exists/);
  assert.throws(() => replaceNoteText([stored()], "n1", aisha, "  ", 1), /Write something/);
  assert.throws(() => replaceNoteText(undefined, "n1", aisha, "x", 1), /no longer exists/);
});

test("removeNote removes only the author's own note", () => {
  const raw = [stored(), stored({ id: "n2", author_id: "admin-b" })];
  assert.deepEqual((removeNote(raw, "n1", "admin-a") as { id: string }[]).map((n) => n.id), ["n2"]);
  assert.throws(() => removeNote(raw, "n2", "admin-a"), /Only the admin who wrote/);
  assert.throws(() => removeNote(raw, "n9", "admin-a"), /no longer exists/);
});

test("readAssignment reads the owner, or null when there is none", () => {
  const assignment = readAssignment({
    id: "admin-b",
    name: "Bilal Sow",
    assigned_at: ts("2026-12-10T08:00:00Z"),
    assigned_by_id: "admin-a",
    assigned_by_name: "Aisha Bah",
  });
  assert.equal(assignment?.name, "Bilal Sow");
  assert.equal(assignment?.assignedById, "admin-a");
  assert.equal(assignment?.assignedAt?.toISOString(), "2026-12-10T08:00:00.000Z");
  assert.equal(readAssignment(null), null);
  assert.equal(readAssignment(undefined), null);
  assert.equal(readAssignment({ name: "No id" }), null);
});

test("assignedLabel names the owner and marks the signed-in admin", () => {
  const assignment = readAssignment({ id: "admin-b", name: "Bilal Sow" });
  assert.equal(assignedLabel(assignment), "Assigned to: Bilal Sow");
  assert.equal(assignedLabel(assignment, "admin-a"), "Assigned to: Bilal Sow");
  assert.equal(assignedLabel(assignment, "admin-b"), "Assigned to: Bilal Sow (you)");
  assert.equal(assignedLabel(null, "admin-b"), "Unassigned");
});

test("isAssignedTo powers the Assigned to me filter", () => {
  const assignment = readAssignment({ id: "admin-b", name: "Bilal Sow" });
  assert.equal(isAssignedTo(assignment, "admin-b"), true);
  assert.equal(isAssignedTo(assignment, "admin-a"), false);
  assert.equal(isAssignedTo(null, "admin-b"), false);
  assert.equal(isAssignedTo(assignment, null), false);
});

test("groupAssignment gives a family class one owner, the latest if documents disagree", () => {
  const older = readAssignment({ id: "admin-a", name: "Aisha Bah", assigned_at: ts("2026-12-01T00:00:00Z") });
  const newer = readAssignment({ id: "admin-b", name: "Bilal Sow", assigned_at: ts("2026-12-05T00:00:00Z") });
  assert.equal(groupAssignment([older, null, newer])?.id, "admin-b");
  assert.equal(groupAssignment([null, older])?.id, "admin-a");
  assert.equal(groupAssignment([null, null]), null);
  assert.equal(groupAssignment([]), null);
});

test("buildAssignment and buildHistoryEntry record who did it and when", () => {
  assert.deepEqual(buildAssignment(bilal, aisha, "AT"), {
    id: "admin-b",
    name: "Bilal Sow",
    assigned_at: "AT",
    assigned_by_id: "admin-a",
    assigned_by_name: "Aisha Bah",
  });
  assert.throws(() => buildAssignment({ id: "", name: "" }, aisha, "AT"), /Choose an admin/);
  assert.deepEqual(buildHistoryEntry(bilal, aisha, "AT"), {
    to_id: "admin-b",
    to_name: "Bilal Sow",
    by_id: "admin-a",
    by_name: "Aisha Bah",
    at: "AT",
  });
  assert.deepEqual(buildHistoryEntry(null, aisha, "AT"), { to_id: "", to_name: "", by_id: "admin-a", by_name: "Aisha Bah", at: "AT" });
});

test("history reads as claimed, assigned or removed, merged oldest first", () => {
  const history = mergeAssignmentHistory([
    readAssignmentHistory([
      { to_id: "admin-b", to_name: "Bilal Sow", by_id: "admin-a", by_name: "Aisha Bah", at: ts("2026-12-02T00:00:00Z") },
      { to_id: "admin-a", to_name: "Aisha Bah", by_id: "admin-a", by_name: "Aisha Bah", at: ts("2026-12-01T00:00:00Z") },
    ]),
    // The same change, written to a sibling's document, shows once.
    readAssignmentHistory([
      { to_id: "admin-b", to_name: "Bilal Sow", by_id: "admin-a", by_name: "Aisha Bah", at: ts("2026-12-02T00:00:00Z") },
      { to_id: "", to_name: "", by_id: "admin-b", by_name: "Bilal Sow", at: ts("2026-12-03T00:00:00Z") },
    ]),
  ]);
  assert.deepEqual(history.map(historyLine), [
    "Aisha Bah claimed it",
    "Aisha Bah assigned it to Bilal Sow",
    "Bilal Sow removed the assignment",
  ]);
  assert.deepEqual(readAssignmentHistory("nope"), []);
});

test("notesCountLabel", () => {
  assert.equal(notesCountLabel(0), "Add note");
  assert.equal(notesCountLabel(1), "1 note");
  assert.equal(notesCountLabel(3), "3 notes");
});

test("formatNoteTime shows date and time", () => {
  assert.equal(formatNoteTime(new Date("2026-12-24T20:05:00Z"), "America/New_York"), "Dec 24, 2026, 3:05 PM");
  assert.equal(formatNoteTime(null), "");
});

test("toDate accepts Dates and Timestamp-likes only", () => {
  assert.equal(toDate(new Date("2026-01-01T00:00:00Z"))?.toISOString(), "2026-01-01T00:00:00.000Z");
  assert.equal(toDate(new Date("nope")), null);
  assert.equal(toDate("2026-01-01"), null);
  assert.equal(toDate(null), null);
});

test("sortAssignable puts the signed-in admin first and drops duplicates", () => {
  const sorted = sortAssignable(
    [{ id: "z", name: "zara" }, { id: "me", name: "Yusuf" }, { id: "a", name: "Amina" }, { id: "a", name: "Amina" }, { id: "", name: "x" }],
    "me",
  );
  assert.deepEqual(sorted.map((p) => p.id), ["me", "a", "z"]);
});

// ─── An application that grew out of an unfinished one ────────────────────

const owner = (id: string, name: string, at: string) => ({
  id,
  name,
  assigned_at: ts(at),
  assigned_by_id: id,
  assigned_by_name: name,
});

test("readNotes marks notes stored on the linked unfinished application", () => {
  assert.equal(readNotes([stored()], "app-1")[0].fromDraft, false);
  assert.equal(readNotes([stored()], "draft-1", true)[0].fromDraft, true);
});

test("noteCollection sends an edit to where the note is stored", () => {
  assert.equal(noteCollection({ fromDraft: false }, "enrollments"), "enrollments");
  assert.equal(noteCollection({ fromDraft: true }, "enrollments"), "enrollment_drafts");
  assert.equal(noteCollection({ fromDraft: false }, "enrollment_drafts"), "enrollment_drafts");
});

test("an application keeps the notes written while it was unfinished, oldest first", () => {
  const draft = readBundle({ admin_notes: [stored({ id: "d1", text: "Mother will finish tonight." })] }, "draft-1", true);
  const own = readBundle(
    { admin_notes: [stored({ id: "a1", text: "Trial booked.", created_at: ts("2026-12-03T09:00:00Z") })] },
    "app-1",
  );
  const merged = inheritDraftNotes(own, false, draft);
  assert.deepEqual(merged.adminNotes.map((n) => [n.docId, n.id, n.fromDraft]), [
    ["draft-1", "d1", true],
    ["app-1", "a1", false],
  ]);
});

test("two children of one family show the unfinished application's note once", () => {
  const draftData = { admin_notes: [stored({ id: "d1" })] };
  const first = inheritDraftNotes(readBundle({}, "app-1"), false, readBundle(draftData, "draft-1", true));
  const second = inheritDraftNotes(readBundle({}, "app-2"), false, readBundle(draftData, "draft-1", true));
  assert.equal(mergeGroupNotes([first.adminNotes, second.adminNotes]).length, 1);
});

test("the unfinished application's owner stands until the application itself is assigned", () => {
  const draft = readBundle({ assigned_admin: owner("admin-a", "Aisha Bah", "2026-12-01T10:00:00Z") }, "draft-1", true);

  const untouched = {};
  assert.equal(ownerDecided(untouched), false);
  assert.equal(inheritDraftNotes(readBundle(untouched, "app-1"), ownerDecided(untouched), draft).assignedAdmin?.id, "admin-a");

  const reassigned = { assigned_admin: owner("admin-b", "Binta Sow", "2026-12-02T10:00:00Z") };
  assert.equal(ownerDecided(reassigned), true);
  assert.equal(inheritDraftNotes(readBundle(reassigned, "app-1"), ownerDecided(reassigned), draft).assignedAdmin?.id, "admin-b");
});

test("removing the assignment does not bring the unfinished application's owner back", () => {
  const draft = readBundle({ assigned_admin: owner("admin-a", "Aisha Bah", "2026-12-01T10:00:00Z") }, "draft-1", true);
  const unassigned = { assigned_admin: null };
  assert.equal(ownerDecided(unassigned), true);
  assert.equal(inheritDraftNotes(readBundle(unassigned, "app-1"), ownerDecided(unassigned), draft).assignedAdmin, null);
});

test("ownership history runs from the unfinished application into the submitted one", () => {
  const entry = (to: string, by: string, at: string) => ({ to_id: to, to_name: to, by_id: by, by_name: by, at: ts(at) });
  const draft = readBundle({ assignment_history: [entry("a", "a", "2026-12-01T10:00:00Z")] }, "draft-1", true);
  const own = readBundle({ assignment_history: [entry("b", "a", "2026-12-02T10:00:00Z")] }, "app-1");
  assert.deepEqual(inheritDraftNotes(own, true, draft).assignmentHistory.map((h) => h.toId), ["a", "b"]);
});

test("an application with no unfinished one behind it is read as it is", () => {
  const own = readBundle({ admin_notes: [stored()] }, "app-1");
  assert.equal(inheritDraftNotes(own, false, null), own);
});

// ─── How a thread of notes is shown ───────────────────────────────────────

const NY = "America/New_York";

test("initialsOf gives the two letters for a person's badge", () => {
  assert.equal(initialsOf("Aisha Bah"), "AB");
  assert.equal(initialsOf("  jean  pierre  dupont "), "JD");
  assert.equal(initialsOf("Mariam"), "MA");
  assert.equal(initialsOf("Élise Ñ"), "ÉÑ");
  assert.equal(initialsOf(""), "A");
});

test("avatarTone gives one person the same colour every time, within range", () => {
  assert.equal(avatarTone("admin-a", 8), avatarTone("admin-a", 8));
  for (const id of ["admin-a", "admin-b", "x", "", "Hg3yRHsomething"]) {
    const tone = avatarTone(id, 8);
    assert.ok(Number.isInteger(tone) && tone >= 0 && tone < 8);
  }
  assert.equal(avatarTone("admin-a", 0), 0);
});

test("relativeTime reads like a person would say it, and stops after a week", () => {
  const now = new Date("2026-12-24T20:00:00Z");
  const ago = (ms: number) => relativeTime(new Date(now.getTime() - ms), now);
  assert.equal(ago(20_000), "just now");
  assert.equal(ago(12 * 60_000), "12 min ago");
  assert.equal(ago(3 * 3_600_000), "3 h ago");
  assert.equal(ago(26 * 3_600_000), "1 day ago");
  assert.equal(ago(3 * 86_400_000), "3 days ago");
  assert.equal(ago(8 * 86_400_000), "");
  // Saved just after the screen last read the clock: still "just now".
  assert.equal(relativeTime(new Date(now.getTime() + 45_000), now), "just now");
  assert.equal(relativeTime(new Date(now.getTime() + 10 * 60_000), now), "");
  assert.equal(relativeTime(null, now), "");
});

test("dayLabel says Today and Yesterday by the reader's own calendar", () => {
  const now = new Date("2026-12-25T02:00:00Z"); // 9 PM on Dec 24 in New York
  assert.equal(dayLabel(new Date("2026-12-24T15:00:00Z"), now, NY), "Today");
  assert.equal(dayLabel(new Date("2026-12-24T03:00:00Z"), now, NY), "Yesterday"); // 10 PM Dec 23
  assert.equal(dayLabel(new Date("2026-12-22T15:00:00Z"), now, NY), "Tue, Dec 22, 2026");
});

test("dayLabel finds yesterday across a 23-hour day", () => {
  // 12:30 AM on Mon Mar 9 2026 in New York, the day after clocks went forward.
  const now = new Date("2026-03-09T04:30:00Z");
  assert.equal(dayLabel(new Date("2026-03-08T16:00:00Z"), now, NY), "Yesterday");
  assert.equal(dayLabel(new Date("2026-03-07T16:00:00Z"), now, NY), "Sat, Mar 7, 2026");
});

test("formatNoteClock shows the time alone", () => {
  assert.equal(formatNoteClock(new Date("2026-12-24T20:05:00Z"), NY), "3:05 PM");
  assert.equal(formatNoteClock(null), "");
});

test("buildTimeline tells the story in order: a heading per day, notes and ownership changes between", () => {
  const notes = readNotes(
    [
      stored({ id: "n1", created_at: ts("2026-12-23T15:00:00Z") }),
      stored({ id: "n2", created_at: ts("2026-12-24T18:00:00Z") }),
    ],
    "app-1",
  );
  const history = readAssignmentHistory([
    { to_id: "admin-a", to_name: "Aisha Bah", by_id: "admin-a", by_name: "Aisha Bah", at: ts("2026-12-24T16:00:00Z") },
  ]);
  const timeline = buildTimeline(notes, history, new Date("2026-12-24T20:00:00Z"), NY);
  assert.deepEqual(
    timeline.map((item) => (item.kind === "day" ? item.label : item.kind === "note" ? `note ${item.note.id}` : item.text)),
    ["Yesterday", "note n1", "Today", "Aisha Bah claimed it", "note n2"],
  );
  assert.equal(new Set(timeline.map((item) => item.key)).size, timeline.length);
});

test("buildTimeline keeps a note with no time, without a heading", () => {
  const notes = readNotes([stored({ id: "n0", created_at: null })], "app-1");
  assert.deepEqual(buildTimeline(notes, [], new Date("2026-12-24T20:00:00Z"), NY).map((item) => item.kind), ["note"]);
  assert.deepEqual(buildTimeline([], [], new Date(), NY), []);
});

test("latestNote is the newest one, whatever order they arrive in", () => {
  const notes = readNotes(
    [
      stored({ id: "new", created_at: ts("2026-12-24T18:00:00Z") }),
      stored({ id: "old", created_at: ts("2026-12-01T10:00:00Z") }),
    ],
    "app-1",
  );
  assert.equal(latestNote(notes)?.id, "new");
  assert.equal(latestNote([]), null);
});

test("previewText puts a note on one line and cuts a long one", () => {
  assert.equal(previewText("Called the mother.\n\nWill   call back."), "Called the mother. Will call back.");
  const long = previewText("word ".repeat(100), 40);
  assert.ok(long.length <= 40 && long.endsWith("…"));
});

test("notesSummary counts the notes and the people who wrote them", () => {
  assert.equal(notesSummary([]), "No notes yet");
  assert.equal(notesSummary(readNotes([stored()], "a")), "1 note · 1 admin");
  assert.equal(
    notesSummary(readNotes([stored({ id: "1" }), stored({ id: "2" }), stored({ id: "3", author_id: "admin-b" })], "a")),
    "3 notes · 2 admins",
  );
});
